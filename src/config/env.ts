import dotenv from 'dotenv';
dotenv.config();

/**
 * Collection of environment variables used by the application.
 */
export const ENV = {
  USER_ADDRESS: process.env.USER_ADDRESS!,            // Trader address to copy
  PROXY_WALLET: process.env.PROXY_WALLET!,            // Wallet address of the copying user
  PRIVATE_KEY: process.env.PRIVATE_KEY!,              // Wallet private key
  CLOB_HTTP_URL: process.env.CLOB_HTTP_URL!,          // URL HTTP of CLOB Polymarket
  CLOB_WS_URL: process.env.CLOB_WS_URL!,              // URL WebSocket of CLOB Polymarket
  FETCH_INTERVAL: Number(process.env.FETCH_INTERVAL) || 1,       // Polling interval (in sec)
  TOO_OLD_TIMESTAMP: Number(process.env.TOO_OLD_TIMESTAMP) || 1, // Old age threshold (in hours)
  RETRY_LIMIT: Number(process.env.RETRY_LIMIT) || 3,             // Maximum number of postOrder attempts

  MONGO_URI: process.env.MONGO_URI!,                    // MongoDB Connection URI
  RPC_URL: process.env.RPC_URL!,                        // URL RPC per Polygon
  USDC_CONTRACT_ADDRESS: process.env.USDC_CONTRACT_ADDRESS!, // USDC Contract Address

// Telegram variables (bot token and group or user chat ID)
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,  // (eg. '123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11')
  TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID,       // (eg. '-987654321')
};
