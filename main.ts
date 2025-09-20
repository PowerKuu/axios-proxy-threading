import { Axios, AxiosProxyConfig, InternalAxiosRequestConfig, AxiosResponse, AxiosError } from "axios";
import { HttpsProxyAgent } from "https-proxy-agent";

export type Proxy = {
    protocol: "http" | "https"
    host: string
    port: number
    auth?: {
        username: string
        password: string
    }
    maxRPS: number
}

interface Config {
    proxies: Proxy[]

    maxConcurrentRequests?: number
    retriesPerRequest?: number
    maxFailedRequestsPerProxy?: number
    availableProxyCheckInterval?: number
}

type ProxyData = {
    requestsThisSecond: number
    proxy: Proxy
    failedRequests: number
    blacklisted: boolean
    avgResponseTime: number
    totalRequests: number
    totalResponseTime: number
}

interface ExtendedAxiosRequestConfig extends InternalAxiosRequestConfig {
    metadata?: { proxyId: string, startTime: number }
    retryCount?: number
}

function getProxyId(proxy: Proxy) {
    // Create a consistent string representation for the proxy
    const proxyString = `${proxy.protocol}://${proxy.host}:${proxy.port}`
    const buffer = Buffer.from(proxyString)
    return buffer.toString("base64")
}

function createProxyAgent(proxy: Proxy) {
    const proxyUrl = proxy.auth
        ? `${proxy.protocol}://${proxy.auth.username}:${proxy.auth.password}@${proxy.host}:${proxy.port}`
        : `${proxy.protocol}://${proxy.host}:${proxy.port}`;

    return new HttpsProxyAgent(proxyUrl);
}


export function axiosProxyRateLimit(client: Axios, {proxies, retriesPerRequest = 3, maxFailedRequestsPerProxy = 3, availableProxyCheckInterval = 10, maxConcurrentRequests }: Config) {
    if (!proxies || proxies.length === 0) {
        throw new Error("No proxies provided. At least one proxy is required.")
    }

    let proxyQueue: Record<string, ProxyData> = Object.fromEntries(proxies.map((proxy) => [getProxyId(proxy), {
        requestsThisSecond: 0,
        proxy: proxy,
        failedRequests: 0,
        blacklisted: false,
        avgResponseTime: 0,
        totalRequests: 0,
        totalResponseTime: 0
    }]))

    let concurrentRequests = 0

    // Start interval to reset rate limits
    const rateLimitInterval = setInterval(() => {
        for (const proxyId in proxyQueue) {
            const proxy = proxyQueue[proxyId]
            proxy.requestsThisSecond = 0
        }
    }, 1000)

    function getAvailableProxy(): ProxyData | null {
        if (maxConcurrentRequests && concurrentRequests >= maxConcurrentRequests) return null

        // Check if all proxies are blacklisted
        const allBlacklisted = Object.values(proxyQueue).every(proxy => proxy.blacklisted)
        if (allBlacklisted) {
            throw new Error("All proxies have been blacklisted due to too many failed requests. No available proxies remaining.")
        }

        // Get all available proxies and sort by failedRequests first, then by speed, then by load
        const availableProxies = Object.values(proxyQueue)
            .filter(proxyData => !proxyData.blacklisted && proxyData.requestsThisSecond < proxyData.proxy.maxRPS)
            .sort((a, b) => {
                // First sort by failedRequests (ascending - fewer failures first)
                if (a.failedRequests !== b.failedRequests) {
                    return a.failedRequests - b.failedRequests
                }
                // Then sort by avgResponseTime (ascending - faster first)
                // If no requests yet, treat as fastest (0 response time)
                const aSpeed = a.totalRequests > 0 ? a.avgResponseTime : 0
                const bSpeed = b.totalRequests > 0 ? b.avgResponseTime : 0
                if (aSpeed !== bSpeed) {
                    return aSpeed - bSpeed
                }
                // Finally sort by requestsThisSecond (ascending - less loaded first)
                return a.requestsThisSecond - b.requestsThisSecond
            })

        if (availableProxies.length === 0) return null

        const selectedProxy = availableProxies[0]
        selectedProxy.requestsThisSecond++ // Increment immediately to reserve this slot
        return selectedProxy
    }

    function updateProxyStats(proxyId: string, success: boolean, responseTime?: number) {
        const proxy = proxyQueue[proxyId]
        if (!proxy) return // Safety check

        if (!success) proxy.failedRequests++
        else proxy.failedRequests = 0

        // Update response time tracking for successful requests
        if (success && responseTime !== undefined) {
            proxy.totalRequests++
            proxy.totalResponseTime += responseTime
            proxy.avgResponseTime = proxy.totalResponseTime / proxy.totalRequests
        }

        if (proxy.failedRequests > maxFailedRequestsPerProxy) {
           proxy.blacklisted = true
        }
    }

    client.interceptors.request.use(async (config: ExtendedAxiosRequestConfig) => {
        let availableProxy = getAvailableProxy()

        while (!availableProxy) {
            await new Promise(resolve => setTimeout(resolve, availableProxyCheckInterval))
            availableProxy = getAvailableProxy()
        }

        concurrentRequests += 1

        const proxyId = getProxyId(availableProxy.proxy)
        config.metadata = { proxyId, startTime: Date.now() }

        // Use proxy agent instead of Axios built-in proxy config
        const agent = createProxyAgent(availableProxy.proxy);
        config.httpsAgent = agent;
        config.httpAgent = agent;

        return config
    })

    client.interceptors.response.use(
        (response: AxiosResponse) => {
            concurrentRequests = Math.max(concurrentRequests - 1, 0)

            const config = response.config as ExtendedAxiosRequestConfig
            const proxyId = config.metadata?.proxyId
            const startTime = config.metadata?.startTime
            if (proxyId && startTime) {
                const responseTime = Date.now() - startTime
                updateProxyStats(proxyId, true, responseTime)
            }
            return response
        },
        async (error: AxiosError) => {
            // Only decrement when we're not retrying
            concurrentRequests = Math.max(concurrentRequests - 1, 0)

            const config = error.config as ExtendedAxiosRequestConfig
            const proxyId = config?.metadata?.proxyId
            if (proxyId) updateProxyStats(proxyId, false)

            if (config && (config.retryCount || 0) < retriesPerRequest) {
                config.retryCount = (config.retryCount || 0) + 1
                // Don't decrement here since we're retrying - the retry will reuse the same slot
                return client.request(config)
            }

            return Promise.reject(error)
        }
    )

    return {
        cleanup: () => clearInterval(rateLimitInterval)
    }
}