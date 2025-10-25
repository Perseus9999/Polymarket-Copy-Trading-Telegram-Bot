import { ClobClient, OrderType, Side } from '@polymarket/clob-client';
import { UserActivityInterface, UserPositionInterface } from '../interfaces/User';
import { ENV } from '../config/env';
import { getUserActivityModel } from '../models/userHistory';
import axios from 'axios';

interface BotParams {
  leaderWallet: string
  tradeAmountFixed: number
  minAmount: number
  maxAmount: number
  tradeRate: number,
}

const USER_ADDRESS = ENV.USER_ADDRESS;
const RETRY_LIMIT = ENV.RETRY_LIMIT;
const UserActivity = getUserActivityModel(USER_ADDRESS);

const sendTelegramMessage = async (message: string) => {
  if (!ENV.TELEGRAM_BOT_TOKEN || !ENV.TELEGRAM_CHAT_ID) return;
  const url = `https://api.telegram.org/bot${ENV.TELEGRAM_BOT_TOKEN}/sendMessage`;
  await axios.post(url, {
    chat_id: ENV.TELEGRAM_CHAT_ID,
    text: message
  });
};

const postOrder = async (
  clobClient: ClobClient,
  condition: string,
  my_position: UserPositionInterface | undefined,
  user_position: UserPositionInterface | undefined,
  trade: UserActivityInterface,
  my_balance: number,
  user_balance: number,
  botParams: BotParams
) => {
  // [Case 'merge' omitted...]
  // Use rate from settings
  // === BUY Strategy ===
  if (condition === 'buy') {
    console.log('Buy Strategy...');
    // Use rate calculated by using personal balance (my_balance) and copied user (user_balance)
    // const originalUserBalance = user_balance + (trade.usdcSize ?? 0);
    // const ratio = my_balance / originalUserBalance;

    // Calculate how much to invest based on the proportion
    const ratio = botParams.tradeRate / 100;
    console.log('ratio', ratio.toFixed(4));
    let remaining = (trade.usdcSize ?? 0) * ratio;
    // If the proportional amount is less than 1 USDC, we invest 1 USDC minimum
    // if (remaining > 0 && remaining < 1) {
    //   console.log('Proportional amount < 1 USDC, set to 1 USDC');
    //   remaining = 1;
    // }
    let retry = 0;
    while (remaining > 0 && retry < RETRY_LIMIT) {
      const orderBook = await clobClient.getOrderBook(trade.asset);
      if (!orderBook.asks || orderBook.asks.length === 0) {
        console.log('No asks found');
        await UserActivity.updateOne({ _id: trade._id }, { bot: true });
        break;
      }
      const minPriceAsk = orderBook.asks.reduce((min, ask) =>
        parseFloat(ask.price) < parseFloat(min.price) ? ask : min, orderBook.asks[0]
      );
      console.log('Min price ask:', minPriceAsk);
      if (parseFloat(minPriceAsk.price) - 0.05 > trade.price) {
        console.log(`Price too high for user's operation - I don't copy`);
        await UserActivity.updateOne({ _id: trade._id }, { bot: true });
        break;
      }
      let order_args;
      // If the remaining budget allows you to buy all available sizes
      if (remaining <= parseFloat(minPriceAsk.size) * parseFloat(minPriceAsk.price)) {
        order_args = {
          side: Side.BUY,
          tokenID: trade.asset,
          amount: remaining,
          price: parseFloat(minPriceAsk.price),
        };
      } else {
        // Otherwise I buy everything I find at the lowest price
        order_args = {
          side: Side.BUY,
          tokenID: trade.asset,
          amount: parseFloat(minPriceAsk.size) * parseFloat(minPriceAsk.price),
          price: parseFloat(minPriceAsk.price),
        };
      }
      console.log('Order args:', order_args);
      const signedOrder = await clobClient.createMarketOrder(order_args);
      const resp = await clobClient.postOrder(signedOrder, OrderType.FOK);
      if (resp.success === true) {
        console.log('BUY order executed successfully:', resp);
        retry = 0;
        remaining -= order_args.amount * order_args.price;
        break;
      } else {
        retry += 1;
        console.log('Error executing BUY order, I will try again...', resp);
      }
    }
    // Report completion or failure to the database and send Telegram notification
    if (retry >= RETRY_LIMIT) {
      await UserActivity.updateOne({ _id: trade._id }, { bot: true, botExcutedTime: retry });
      await sendTelegramMessage(`❌ Operation *BUY* condition ${trade.conditionId} failed after ${retry} attempts.`);
    } else {
      await UserActivity.updateOne({ _id: trade._id }, { bot: true });
      await sendTelegramMessage(`✅ Operation *BUY* condition ${trade.conditionId} completed successfully.`);
    }
  }
  // === SELL Strategy ===
  else if (condition === 'sell') {
    console.log('Sell Strategy...');
    let remaining = 0;
    if (!my_position) {
      console.log('No positions to sell');
      await UserActivity.updateOne({ _id: trade._id }, { bot: true });
      await sendTelegramMessage(`⚠️ Operation *SELL* condition ${trade.conditionId} ignored: No positions to sell.`);
      return;
    } else if (!user_position) {
      remaining = my_position.size;
    } else {
      // const ratio = (trade.size ?? 0) / ((user_position.size ?? 0) + (trade.size ?? 0));
      const ratio = botParams.tradeRate / 100;
      console.log('ratio', ratio.toFixed(4));
      // remaining = (my_position.size ?? 0) * ratio;
      remaining = (trade.size ?? 0) * ratio;
      // If the proportional result is < 1 USDC, we sell to get 1 USDC
      // if (remaining > 0 && remaining * (trade.price ?? 0) < 1) {
      //   console.log('Proportional amount < 1 USDC, I sell quantity for 1 USDC');
      //   remaining = 1 / (trade.price ?? 1);
      // }
    }
    let retry = 0;
    while (remaining > 0 && retry < RETRY_LIMIT) {
      const orderBook = await clobClient.getOrderBook(trade.asset);
      if (!orderBook.bids || orderBook.bids.length === 0) {
        console.log('No bids found');
        await UserActivity.updateOne({ _id: trade._id }, { bot: true });
        break;
      }
      const maxPriceBid = orderBook.bids.reduce((max, bid) =>
        parseFloat(bid.price) > parseFloat(max.price) ? bid : max, orderBook.bids[0]
      );
      console.log('Max price bid:', maxPriceBid);
      let order_args;
      if (remaining <= parseFloat(maxPriceBid.size)) {
        order_args = {
          side: Side.SELL,
          tokenID: trade.asset,
          amount: remaining,
          price: parseFloat(maxPriceBid.price),
        };
      } else {
        order_args = {
          side: Side.SELL,
          tokenID: trade.asset,
          amount: parseFloat(maxPriceBid.size),
          price: parseFloat(maxPriceBid.price),
        };
      }
      console.log('Order args:', order_args);
      const signedOrder = await clobClient.createMarketOrder(order_args);
      const resp = await clobClient.postOrder(signedOrder, OrderType.FOK);
      if (resp.success === true) {
        console.log('SELL order executed successfully:', resp);
        retry = 0;
        remaining -= order_args.amount;
        break;
      } else {
        retry += 1;
        console.log('SELL order execution error, I will try again...', resp);
      }
    }
    // Report completion or failure to the database and send Telegram notification
    if (retry >= RETRY_LIMIT) {
      await UserActivity.updateOne({ _id: trade._id }, { bot: true, botExcutedTime: retry });
      await sendTelegramMessage(`❌ Operation *SELL* condition ${trade.conditionId} failed after ${retry} attempts.`);
    } else {
      await UserActivity.updateOne({ _id: trade._id }, { bot: true });
      await sendTelegramMessage(`✅ Operation *SELL* condition ${trade.conditionId} completed successfully.`);
    }
  }
  // Other cases (merge, etc.) remain unchanged...
};

export default postOrder;
