require('dotenv').config();
const express = require('express');
const axios = require('axios');

const app = express();
app.use(express.json());

let cachedToken = null;
let instanceUrl = null;
let tokenExpiry = 0;

async function getValidToken() {
  if (cachedToken && Date.now() < tokenExpiry) {
    return { accessToken: cachedToken, instanceUrl };
  }

  const resp = await axios.post(
    `${process.env.SF_DOMAIN}/services/oauth2/token`,
    new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: process.env.SF_CLIENT_ID,
      client_secret: process.env.SF_CLIENT_SECRET
    })
  );

  cachedToken = resp.data.access_token;
  instanceUrl = resp.data.instance_url;
  tokenExpiry = Date.now() + (110 * 60 * 1000); // refresh a bit before real ~2hr expiry

  return { accessToken: cachedToken, instanceUrl };
}

function verifyPrintLogicRequest(req, res, next) {
  const key = req.query.key || req.headers['x-printlogic-key'];
  if (key !== process.env.PRINTLOGIC_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

app.post(/^\/pl\/.+$/, verifyPrintLogicRequest, async (req, res) => {
  const subPath = req.path.replace(/^\/pl\//, ''); // e.g. "customer", "quote-status"

  try {
    console.log(`[${subPath}] Received from PrintLogic:`, JSON.stringify(req.body));

    const { accessToken, instanceUrl } = await getValidToken();

    const sfResp = await axios.post(`${instanceUrl}/services/apexrest/pl/${subPath}`,
      req.body,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        }
      }
    );

    console.log(`[${subPath}] Salesforce response:`, sfResp.status, sfResp.data);
    res.status(sfResp.status).json(sfResp.data);
  } catch (err) {
    const sfError = err.response?.data;
    console.error(`[${subPath}] Error:`, sfError || err.message);
    res.status(err.response?.status || 500).json({error: 'Failed to forward to Salesforce',details: sfError || err.message});
  }
});

// Health check
app.get('/', (req, res) => {
  res.send('PrintLogic <-> Salesforce middleware is running!');
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Middleware listening on port ${PORT}`);
});