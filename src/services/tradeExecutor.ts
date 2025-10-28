import { ClobClient } from '@polymarket/clob-client';
import { UserActivityInterface, UserPositionInterface } from '../interfaces/User';
import { ENV } from '../config/env';
import { getUserActivityModel } from '../models/userHistory';
import fetchData from '../utils/fetchData';
import getMyBalance from '../utils/getMyBalance';
import postOrder from '../utils/postOrder';
import axios from 'axios';
import postStandardOrder from '../utils/postStandardOrder';
import { bot, getPauseState, isPaused, setPause } from '..';
import moment from 'moment';

interface BotParams {
  leaderWallet: string
  tradeAmountFixed: number
  tradeRate: number
  minAmount: number
  maxAmount: number
  tradeType: string
}

// const USER_ADDRESS = ENV.USER_ADDRESS;
const PROXY_WALLET = ENV.PROXY_WALLET;
const RETRY_LIMIT = ENV.RETRY_LIMIT;

// Function to send a Telegram message
const sendTelegramMessage = async (message: string) => {
  if (!ENV.TELEGRAM_BOT_TOKEN || !ENV.TELEGRAM_CHAT_ID) return;
  const url = `https://api.telegram.org/bot${ENV.TELEGRAM_BOT_TOKEN}/sendMessage`;
  await axios.post(url, {
    chat_id: ENV.TELEGRAM_CHAT_ID,
    text: message,
  });
};

let temp_trades: UserActivityInterface[] = [];

const readTempTrade = async (botParams: BotParams) => {
  const UserActivity = getUserActivityModel(botParams.leaderWallet);
  temp_trades = (
    await UserActivity.find({
      $and: [{ type: 'TRADE' }, { bot: false }, { botExcutedTime: { $lt: RETRY_LIMIT } }],
    }).exec()
  ).map((trade) => trade as UserActivityInterface);
  console.log("temp_trades before filter =>", temp_trades.length);

  temp_trades = temp_trades.filter((trade: UserActivityInterface) => {
    const currentTimestamp = Math.floor(moment().valueOf() / 1000);
    return trade.timestamp + ENV.TOO_OLD_TIMESTAMP * 60 > currentTimestamp; // Fetch user transactions only an minute before
  })
  console.log("temp_trades after filter =>", temp_trades.length);
};

const doTrading = async (clobClient: ClobClient, botParams: BotParams, chatId: number) => {
  console.log('Do trading Bot Params =>', botParams);
  const my_balance = await getMyBalance(PROXY_WALLET); // Current USDC balance in my wallet
  const user_balance = await getMyBalance(botParams.leaderWallet); // Current USDC balance of the copied user

  console.log('My current balance:', my_balance);
  console.log('User current balance:', user_balance);

  if (Number(my_balance) < 1) {
    bot.sendMessage(chatId, '⚠️ Your wallet balance is less than 1 USD. Please charge your Proxy wallet and restart bot.')
    setPause();
  }

  for (const trade of temp_trades) {
    // Log and notification of attempted operation
    const UserActivity = getUserActivityModel(botParams.leaderWallet);
    console.log('Trade to copy:', trade);
    await sendTelegramMessage(
      `🔄 Attempted operation: *${trade.side}* on the condition ${trade.conditionId} ` +
      `(volume USDC: ${trade.usdcSize ?? (trade.size * trade.price).toFixed(2)})`
    );


    // Calculate USDC amount of user transaction
    const tradeAmount: number =
      trade.side === 'BUY'
        ? Number(trade.usdcSize)
        : Number(trade.size) * Number(trade.price);

    if (tradeAmount < botParams.minAmount) {
      console.log(`Operation ignored (${tradeAmount.toFixed(2)} USDC < ${botParams.minAmount} USDC)`);
      await UserActivity.updateOne({ _id: trade._id }, { bot: true });
      await sendTelegramMessage(
        `⚠️ Operation ignored: Amount ${tradeAmount.toFixed(2)} USDC below the ${botParams.minAmount} USDC threshold.`
      );
      continue; // Go to the next operation
    }

    if (tradeAmount > botParams.maxAmount) {
      console.log(`Operation ignored (${tradeAmount.toFixed(2)} USDC > ${botParams.maxAmount} USDC)`);
      await UserActivity.updateOne({ _id: trade._id }, { bot: true });
      await sendTelegramMessage(
        `⚠️ Operation ignored: Amount ${tradeAmount.toFixed(2)} USDC above the ${botParams.maxAmount} USDC threshold.`
      );
      continue; // Go to the next operation
    }

    // If it is a BUY and the price is ≥ 0.95, we ignore the trade
    if (trade.side === 'BUY' && trade.price >= 0.95) {
      console.log(`BUY ignored: price ${trade.price} ≥ 0.95`);
      await UserActivity.updateOne({ _id: trade._id }, { bot: true });
      await sendTelegramMessage(
        `⚠️ BUY ignored: price ${trade.price} ≥ 0.95 (higher than the set threshold).`
      );
      continue; // Go to the next operation
    }

    // Get positions and balances
    const my_positions: UserPositionInterface[] = await fetchData(
      `https://data-api.polymarket.com/positions?user=${PROXY_WALLET}`
    );
    const user_positions: UserPositionInterface[] = await fetchData(
      `https://data-api.polymarket.com/positions?user=${botParams.leaderWallet}`
    );
    const my_position = my_positions.find((position) => position.conditionId === trade.conditionId);
    const user_position = user_positions.find(
      (position) => position.conditionId === trade.conditionId
    );

    // Performs the operation on the CLOB Polymarket (buy or sell)

    if (trade.side === 'BUY') {
      if (user_position && my_position && my_position.asset !== trade.asset) {
        // Merge strategy (rare case)
        botParams.tradeType === 'true' ?
          await postOrder(
            clobClient,
            'merge',
            my_position,
            user_position,
            trade,
            my_balance,
            user_balance,
            botParams
          ) : await postStandardOrder(
            clobClient,
            'merge',
            my_position,
            trade,
            botParams
          );
      } else {
        botParams.tradeType === 'true' ?
          await postOrder(
            clobClient,
            'buy',
            my_position,
            user_position,
            trade,
            my_balance,
            user_balance,
            botParams
          ) : await postStandardOrder(
            clobClient,
            'buy',
            my_position,
            trade,
            botParams
          );
      }
    } else if (trade.side === 'SELL') {
      botParams.tradeType === 'true' ?
        await postOrder(
          clobClient,
          'sell',
          my_position,
          user_position,
          trade,
          my_balance,
          user_balance,
          botParams
        ) : await postStandardOrder(
          clobClient,
          'sell',
          my_position,
          trade,
          botParams
        );
    } else {
      console.log('Operation type not supported:', trade.side);
      await UserActivity.updateOne(
        { _id: trade._id },
        { bot: true, botExcutedTime: trade.botExcutedTime + 1 }
      );
    }
    // Success/failure notification is handled within postOrder
  }
};

const tradeExecutor = async (clobClient: ClobClient, botParams: BotParams, chatId: number) => {
  let counter = 0;
  while (!isPaused) {
    console.log(`Checking my balance every seconds... /// ${counter}sec`)
    counter++;
    getPauseState();
    await readTempTrade(botParams); // Read the new operations to be copied
    await doTrading(clobClient, botParams, chatId); // Performs operations
    // Wait before repeating the cycle
    await new Promise((resolve) => setTimeout(resolve, ENV.FETCH_INTERVAL * 1000));
  }
};

export default tradeExecutor;
