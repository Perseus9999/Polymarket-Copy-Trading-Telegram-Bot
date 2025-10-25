import { ClobClient, OrderType, Side } from '@polymarket/clob-client';
import { UserActivityInterface, UserPositionInterface } from '../interfaces/User';
import { ENV } from '../config/env';
import { getUserActivityModel, getUserPositionModel } from '../models/userHistory';
import axios from 'axios';
import fetchData from './fetchData';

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

const postStandardOrder = async (
    clobClient: ClobClient,
    condition: string,
    my_position: UserPositionInterface | undefined,
    trade: UserActivityInterface,
    botParams: BotParams
) => {
    // [Case 'merge' omitted...]
    // Use rate from settings
    // === BUY Strategy ===
    if (condition === 'buy') {
        console.log('Buy Strategy...');
        let retry = 0;
        while (retry < RETRY_LIMIT) {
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
            order_args = {
                side: Side.BUY,
                tokenID: trade.asset,
                amount: botParams.tradeAmountFixed,
                price: parseFloat(minPriceAsk.price),
            };
            console.log('Order args:', order_args);
            const signedOrder = await clobClient.createMarketOrder(order_args);
            const resp = await clobClient.postOrder(signedOrder, OrderType.FOK);
            if (resp.success === true) {
                console.log('BUY order executed successfully:', resp);
                retry = 0;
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
        if (!my_position) {
            console.log('No positions to sell');
            await UserActivity.updateOne({ _id: trade._id }, { bot: true });
            await sendTelegramMessage(`⚠️ Operation *SELL* condition ${trade.conditionId} ignored: No positions to sell.`);
            return;
        }
        let retry = 0;
        while (retry < RETRY_LIMIT) {
            const orderBook = await clobClient.getOrderBook(trade.asset);
            if (!orderBook.bids || orderBook.bids.length === 0) {
                console.log('No bids found');
                await UserActivity.updateOne({ _id: trade._id }, { bot: true });
                break;
            }
            const maxPriceBid = orderBook.bids.reduce((max, bid) =>
                parseFloat(bid.price) > parseFloat(max.price) ? bid : max, orderBook.bids[0]
            );
            const amount = botParams.tradeAmountFixed / parseFloat(maxPriceBid.price)
            const my_positions: UserPositionInterface[] = await fetchData(
                `https://data-api.polymarket.com/positions?user=${ENV.PROXY_WALLET}`
              );
            const my_position = my_positions.find((position) => position.asset === trade.asset)
            let position_balance = my_position?.size;
            console.log('Max price bid:', maxPriceBid);
            if (!position_balance) position_balance = 0;
            let order_args;
            order_args = {
                side: Side.SELL,
                tokenID: trade.asset,
                amount: amount > position_balance ? position_balance : amount,
                price: parseFloat(maxPriceBid.price),
            }
            console.log('Order args:', order_args);
            const signedOrder = await clobClient.createMarketOrder(order_args);
            const resp = await clobClient.postOrder(signedOrder, OrderType.FOK);
            if (resp.success === true) {
                console.log('SELL order executed successfully:', resp);
                retry = 0;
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

export default postStandardOrder;
