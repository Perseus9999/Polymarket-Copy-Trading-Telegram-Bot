import moment from "moment";
import { ENV } from "../config/env";
import axios from "axios";
import fetchData from "../utils/fetchData";
import { isPaused } from "..";

interface BotParams {
    leaderWallet: string
    tradeAmountFixed: number
    tradeRate: number
    minAmount: number
    maxAmount: number
    tradeType: string
}

interface fetchDataType {
    proxyWallet: string;
    timestamp: number;
    conditionId: string;
    type: string;
    size: number;
    usdcSize: number;
    transactionHash: string;
    price: number;
    asset: string;
    side: string;
    outcomeIndex: number;
    title: string;
    slug: string;
    icon: string;
    eventSlug: string;
    outcome: string;
    name: string;
    pseudonym: string;
    bio: string;
    profileImage: string;
    profileImageOptimized: string;
}

let temp_trade: fetchDataType = {
    proxyWallet: '',
    timestamp: 0,
    conditionId: '',
    type: '',
    size: 0,
    usdcSize: 0,
    transactionHash: '',
    price: 0,
    asset: '',
    side: '',
    outcomeIndex: 0,
    title: '',
    slug: '',
    icon: '',
    eventSlug: '',
    outcome: '',
    name: '',
    pseudonym: '',
    bio: '',
    profileImage: '',
    profileImageOptimized: '',
};

let previous_trade_transactionHash = '';
let counter = 1;

const sendTelegramMessage = async (message: string) => {
    if (!ENV.TELEGRAM_BOT_TOKEN || !ENV.TELEGRAM_CHAT_ID) return;
    const url = `https://api.telegram.org/bot${ENV.TELEGRAM_BOT_TOKEN}/sendMessage`;
    await axios.post(url, {
        chat_id: ENV.TELEGRAM_CHAT_ID,
        text: message,
    });
};

const formatTimestamp = (timestamp: number) => {
    // Convert seconds → milliseconds (JS Date expects ms)
    const date = new Date(timestamp * 1000);

    // Format to readable string (local time)
    return date.toLocaleString('en-US', {
        year: 'numeric',
        month: 'short',   // e.g., "Oct"
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,    // use 24-hour time
    });
}

const readTempSpecialTrade = async (botParams: BotParams) => {
    let trades: fetchDataType[] = await fetchData(
        `https://data-api.polymarket.com/activity?user=${botParams.leaderWallet}&limit=1&offset=0`
    );
    // console.log('Fetched trades:', trades[0].timestamp);
    trades = trades.filter((trade: fetchDataType) => {
        let isTradeEnabled = false;
        if (Number(trade.usdcSize) > botParams.minAmount - 1 && Number(trade.usdcSize) < botParams.maxAmount) isTradeEnabled = true;
        else isTradeEnabled = false;
        return isTradeEnabled;
    });
    // console.log('Trades frist filtered:', trades.length);

    trades = trades.filter((trade: fetchDataType) => {
        const currentTimestamp = Math.floor(moment().valueOf() / 1000);
        return trade.timestamp + ENV.TOO_OLD_TIMESTAMP * 60 > currentTimestamp; // Fetch user transactions only an minute before
    })
    // console.log('Trades second filtered:', trades.length);

    let trade = trades[0] ?? null;
    if ( trade == null) {
        console.log(`There is no trade recently. Counter:${counter}`);
        counter++;
        return;
    }
    console.log(`Previous Trade transactionHash = ${previous_trade_transactionHash} \n Current Trade transactionHash = ${trade.transactionHash}`)
    if (previous_trade_transactionHash == trade.transactionHash) {
        return;
    }
    console.log(`Find new Trade. Counter:${counter}`);
    counter++;
    sendTelegramMessage(
        `🔖 Market Title: \n ${trade.title} \n` +
        `⏱️ Trade Time: ${formatTimestamp(trade.timestamp)} \n` +
        `🪙 volume USDC: $${trade.usdcSize ?? (trade.size * trade.price).toFixed(2)} \n` +
        `🔄 Trade Type: ${trade.side} \n` +
        `✅ Share Type: ${trade.outcome} \n`
    );
    previous_trade_transactionHash = trade.transactionHash
}

const specialTradeTrack = async (botParams: BotParams) => {
    console.log('Special Trade Track is running every seconds', ENV.FETCH_INTERVAL, 'seconds');
    while (!isPaused) {
        await readTempSpecialTrade(botParams);
        await new Promise((resolve) => setTimeout(resolve, ENV.FETCH_INTERVAL * 1000)); // Fetch user activities every second
    }
};

export default specialTradeTrack;