import axios from "axios";
import { axiosProxyRateLimit, Proxy } from "./main";
import axiosRateLimit from "axios-rate-limit"


const testAmount = 1000
const maxRPS = 10

const target = "https://data.sec.gov/submissions/CIK0000102909.json"

const proxies1: Proxy[] = []

const proxies2: Proxy[] = []

async function testNoProxy() {
    const client = axios.create()

    const rateLimitClient = axiosRateLimit(client, {
        maxRPS
    })

    const promises = []
    let completed = 0

    for (let i = 0; i < testAmount; i++) {
        promises.push(
            rateLimitClient.get(target, {
                headers: {
                    "User-Agent": `TestCorp testcorp@gmail.com`
                },
                timeout: 7000
            }).then(result => {
                // Validate response data
                if (result.data?.cik !== "0000102909") {
                    throw new Error(`Invalid data: expected cik=0000102909, got ${result.data?.cik}`)
                }
                completed++
                process.stdout.write(`\rNo proxy: ${completed}/${testAmount}`)
                return result
            }).catch(error => {
                completed++
                console.log("FAIL WITH NO PROXY")
                process.stdout.write(`\rNo proxy: ${completed}/${testAmount}`)
                throw error
            })
        )
    }

    const result = await Promise.all(promises)
    console.log() // New line after progress
    return result
}

async function testProxy(proxies: Proxy[],maxConcurrentRequests: number) {
    const client = axios.create()

    const proxyManager = axiosProxyRateLimit(client, {
        proxies,
        maxConcurrentRequests
    })

    const promises = []
    let completed = 0

    // Use concurrent requests like the no-proxy test
    for (let i = 0; i < testAmount; i++) {
        promises.push(
            client.get(target, {
                headers: {
                    "User-Agent": `TestCorp-${Math.random()} ${Math.random()}@gmail.com`
                },
                timeout: 15000
            }).then(result => {
                // Validate response data
                if (result.data?.cik !== "0000102909") {
                    throw new Error(`Invalid data: expected cik=0000102909, got ${result.data?.cik}`)
                }
                completed++
                process.stdout.write(`\rWith proxy: ${completed}/${testAmount}`)
                return result
            }).catch(error => {
                completed++
                console.log(`\nProxy error on request ${completed}: ${error.message}`)
                if (error.code) console.log(`Error code: ${error.code}`)
                if (error.response) console.log(`Response status: ${error.response.status}`)
                process.stdout.write(`\rWith proxy: ${completed}/${testAmount}`)
                throw error
            })
        )
    }

    const results = await Promise.allSettled(promises)
    const successes = results.filter(r => r.status === 'fulfilled')

    console.log() // New line after progress
    proxyManager.cleanup() // Clean up the interval
    return successes.map(r => (r as PromiseFulfilledResult<any>).value)
}

async function testSingleProxy() {
    console.log("Testing single proxy...");
    const singleProxy = proxies2[0]; // Test first proxy

    try {
        const { HttpsProxyAgent } = await import('https-proxy-agent');
        const proxyUrl = `${singleProxy.protocol}://${singleProxy.host}:${singleProxy.port}`;
        const agent = new HttpsProxyAgent(proxyUrl);

        const result = await axios.get(target, {
            httpsAgent: agent,
            httpAgent: agent,
            headers: {
                "User-Agent": "TestCorp test@gmail.com"
            },
            timeout: 15000
        });
        // Validate response data
        if (result.data?.cik !== "0000102909") {
            console.log(`Single proxy test: FAILED - Invalid data: expected cik=0000102909, got ${result.data?.cik}`);
            return false;
        }
        console.log("Single proxy test: SUCCESS");
        return true;
    } catch (error: any) {
        console.log("Single proxy test: FAILED");
        console.log(`Error: ${error.message}`);
        console.log(`Code: ${error.code}`);
        if (error.response) {
            console.log(`Status: ${error.response.status}`);
        }
        return false;
    }
}

async function main() {
    console.log(`Running tests with ${testAmount} requests each...\n`);

    // Test single proxy first
    await testSingleProxy();
    console.log();

    console.log("Testing with proxies2 (no auth)...");
    const proxies2Start = Date.now();
    try {
        const results = await testProxy(proxies2, Infinity);
        const proxies2Time = Date.now() - proxies2Start;
        console.log(`Proxies2 test completed in: ${proxies2Time}ms (${(proxies2Time/1000).toFixed(2)}s)`);
        console.log(`Successful requests: ${results.length}/${testAmount}\n`);
    } catch (error) {
        console.log(`Proxies2 test failed after: ${Date.now() - proxies2Start}ms`);
        console.error(error);
    }

    console.log("Testing with proxies1 (authenticated)...");
    const proxies1Start = Date.now();
    try {
        await testProxy(proxies1, 500);
        const proxies1Time = Date.now() - proxies1Start;
        console.log(`Proxies1 test completed in: ${proxies1Time}ms (${(proxies1Time/1000).toFixed(2)}s)\n`);
    } catch (error) {
        console.log(`Proxies1 test failed after: ${Date.now() - proxies1Start}ms`);
        console.error(error);
    }

    console.log("Testing without proxy...");
    const noProxyStart = Date.now();
    try {
        await testNoProxy();
        const noProxyTime = Date.now() - noProxyStart;
        console.log(`No proxy test completed in: ${noProxyTime}ms (${(noProxyTime/1000).toFixed(2)}s)\n`);
    } catch (error) {
        console.log(`No proxy test failed after: ${Date.now() - noProxyStart}ms`);
        console.error(error);
    }
}

main().catch(console.error);