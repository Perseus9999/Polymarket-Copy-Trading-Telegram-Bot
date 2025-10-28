import moment from 'moment';
import { ENV } from '../config/env';
import { UserActivityInterface, UserPositionInterface } from '../interfaces/User';
import { getUserActivityModel, getUserPositionModel } from '../models/userHistory';
import fetchData from '../utils/fetchData';

interface BotParams {
  leaderWallet: string
  tradeAmountFixed: number
  tradeRate: number
  minAmount: number
  maxAmount: number
  tradeType: string
}

const TOO_OLD_TIMESTAMP = ENV.TOO_OLD_TIMESTAMP;
const FETCH_INTERVAL = ENV.FETCH_INTERVAL;

let temp_trades: UserActivityInterface[] = [];

const init = async (user_address: string) => {
  const UserActivity = getUserActivityModel(user_address);
  temp_trades = (await UserActivity.find().exec()).map((trade) => trade as UserActivityInterface);
};

const fetchTradeData = async (user_address: string) => {
  const UserActivity = getUserActivityModel(user_address);
  const UserPosition = getUserPositionModel(user_address);
  const user_positions: UserPositionInterface[] = await fetchData(
    `https://data-api.polymarket.com/positions?user=${user_address}`
  );
  const user_activities: UserActivityInterface[] = await fetchData(
    `https://data-api.polymarket.com/activity?user=${user_address}&limit=50&offset=0`
  );
  await UserPosition.deleteMany({});
  await UserPosition.insertMany(user_positions);

  try {
    const new_trades = user_activities
      .filter((activity: UserActivityInterface) => {
        return !temp_trades.some(
          (existingActivity: UserActivityInterface) =>
            existingActivity.transactionHash === activity.transactionHash
        );
      })
      .filter((activity: UserActivityInterface) => {
        const currentTimestamp = Math.floor(moment().valueOf() / 1000);
        return activity.timestamp + TOO_OLD_TIMESTAMP * 60 > currentTimestamp; // Fetch user transactions only an minute before
      })
      .map((activity: UserActivityInterface) => {
        return { ...activity, bot: false, botExcutedTime: 0 };
      })
      .sort(
        (a: { timestamp: number }, b: { timestamp: number }) => a.timestamp - b.timestamp
      );
    temp_trades = [...temp_trades, ...new_trades];
    await UserActivity.insertMany(new_trades);
  } catch (error) {
    console.error('Error inserting new trades:', error);
  }
};

const tradeMonitor = async (botParams: BotParams) => {
  console.log('Trade Monitor is running every', FETCH_INTERVAL, 'seconds');
  console.log('Bot Parameters in Trading Monitor: ', botParams)
  await init(botParams.leaderWallet); // Load my orders before server downs
  while (true) {
    await fetchTradeData(botParams.leaderWallet); // Fetch all user activities
    await new Promise((resolve) => setTimeout(resolve, FETCH_INTERVAL * 1000)); // Fetch user activities every second
  }
};

export default tradeMonitor;
