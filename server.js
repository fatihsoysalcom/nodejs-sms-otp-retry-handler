/**
 * Game Receipt Templates: How to Handle SMS OTP Retries in Node.js
 * This standalone Node.js script demonstrates secure OTP generation, rate-limiting
 * for retry attempts to prevent SMS bombing, and mock game receipt generation.
 */

const http = require('http');
const crypto = require('crypto');

// In-memory store for demo purposes (use Redis in production)
const otpStore = new Map();
const rateLimitStore = new Map();

const PORT = 3000;
const RESEND_WINDOW_MS = 30 * 1000; // 30 seconds cooldown for retries
const MAX_RETRIES = 3;

function parseBody(req) {
    return new Promise((resolve) => {
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', () => {
            try {
                resolve(JSON.parse(body));
            } catch {
                resolve({});
            }
        });
    });
}

const server = http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');

    // Endpoint 1: Request or Retry OTP for Game Purchase Receipt
    if (req.method === 'POST' && req.url === '/api/otp/request') {
        const { phone, purchaseId } = await parseBody(req);

        if (!phone || !purchaseId) {
            res.statusCode = 400;
            return res.end(JSON.stringify({ error: 'Phone and purchaseId are required' }));
        }

        const now = Date.now();
        const userLimit = rateLimitStore.get(phone) || { attempts: 0, lastRequest: 0, firstRequest: now };

        // Enforce rate limiting / cooldown to prevent SMS bombing
        if (now - userLimit.lastRequest < RESEND_WINDOW_MS) {
            res.statusCode = 429;
            const waitSec = Math.ceil((RESEND_WINDOW_MS - (now - userLimit.lastRequest)) / 1000);
            return res.end(JSON.stringify({ 
                error: `Please wait ${waitSec} seconds before requesting a new OTP.` 
            }));
        }

        if (userLimit.attempts >= MAX_RETRIES) {
            res.statusCode = 429;
            return res.end(JSON.stringify({ error: 'Maximum retry limit reached. Try again later.' }));
        }

        // Generate secure 6-digit OTP
        const otp = crypto.randomInt(100000, 999999).toString();
        
        // Store OTP with expiration (5 mins)
        otpStore.set(phone, { otp, purchaseId, expiresAt: now + 300000 });

        // Update rate limiter state
        userLimit.attempts += 1;
        userLimit.lastRequest = now;
        rateLimitStore.set(phone, userLimit);

        // Mock SMS Gateway dispatch
        console.log(`[SMS GATEWAY] Sending OTP ${otp} to ${phone} for purchase ${purchaseId}`);

        res.statusCode = 200;
        return res.end(JSON.stringify({
            success: true,
            message: 'OTP sent successfully',
            retryCount: userLimit.attempts,
            cooldownSeconds: RESEND_WINDOW_MS / 1000
        }));
    }

    // Endpoint 2: Verify OTP and Generate Game Receipt
    if (req.method === 'POST' && req.url === '/api/purchase/verify') {
        const { phone, otp, purchaseId, itemName, amount } = await parseBody(req);

        const record = otpStore.get(phone);

        if (!record || record.otp !== otp || record.purchaseId !== purchaseId) {
            res.statusCode = 400;
            return res.end(JSON.stringify({ error: 'Invalid or expired OTP' }));
        }

        if (Date.now() > record.expiresAt) {
            otpStore.delete(phone);
            res.statusCode = 400;
            return res.end(JSON.stringify({ error: 'OTP has expired' }));
        }

        // Cleanup OTP after successful verification
        otpStore.delete(phone);
        rateLimitStore.delete(phone);

        // Generate Game Receipt Template
        const receipt = {
            receiptId: 'RCP-' + crypto.randomBytes(4).toString('hex').toUpperCase(),
            purchaseId,
            item: itemName || 'Legendary Sword Pack',
            amount: amount || '$9.99',
            timestamp: new Date().toISOString(),
            status: 'SUCCESS'
        };

        res.statusCode = 200;
        return res.end(JSON.stringify({
            success: true,
            message: 'Verification successful. Game receipt generated.',
            receipt
        }));
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'Not Found' }));
});

server.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}/`);
});
