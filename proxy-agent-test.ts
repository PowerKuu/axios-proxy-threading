import axios from 'axios';
import { HttpsProxyAgent } from 'https-proxy-agent';

const target = "https://data.sec.gov/submissions/CIK0000102909.json";
const proxyUrl = "http://156.248.87.144:3129";

async function testWithProxyAgent() {
    console.log("Testing with https-proxy-agent...");

    const agent = new HttpsProxyAgent(proxyUrl);

    try {
        const response = await axios.get(target, {
            httpsAgent: agent,
            headers: {
                "User-Agent": "TestCorp test@gmail.com"
            },
            timeout: 15000
        });

        console.log("Success with proxy agent!");
        console.log("Status:", response.status);
        console.log("Data length:", JSON.stringify(response.data).length);
        return true;
    } catch (error: any) {
        console.log("Failed with proxy agent:");
        console.log("Error:", error.message);
        console.log("Code:", error.code);
        return false;
    }
}

testWithProxyAgent();