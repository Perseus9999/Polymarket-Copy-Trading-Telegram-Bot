import { ENV } from './config/env'
import TelegramBot, { CallbackQuery, Message } from 'node-telegram-bot-api'
import tradeMonitor from './services/tradeMonitor'
import tradeExecutor from './services/tradeExecutor'
import createClobClient from './utils/createClobClient'
import connectDB from './config/db'
import { getUserActivityModel } from './models/userHistory'
import getMyBalance from './utils/getMyBalance'
import fetchData from './utils/fetchData'
import { preGetInfo } from './utils/getInfo'
import { UserActivityInterface } from './interfaces/User'
import specialTradeTrack from './services/specialTradeTrack'

// ----------------------
// Types & State
// ----------------------
interface BotParams {
    leaderWallet: string
    tradeAmountFixed: number
    tradeRate: number
    minAmount: number
    maxAmount: number
    tradeType: string
}

interface TempState {
    editing?: keyof BotParams | 'copying' | 'tracking'
}

interface CopiedTrader {
    address: string
    mode: 'copy' | 'track'
    active: boolean
}

if (!ENV.TELEGRAM_BOT_TOKEN) {
    throw new Error('❌ TELEGRAM_BOT_TOKEN not found in .env file')
}

export const bot = new TelegramBot(ENV.TELEGRAM_BOT_TOKEN, { polling: true })
export let isPaused = false

// Global in-memory state
let botParams: BotParams = {
    leaderWallet: ENV.USER_ADDRESS || '',
    tradeAmountFixed: 1,
    minAmount: 0.5,
    maxAmount: 100,
    tradeRate: 6,
    tradeType: 'false'
}

let tempParams: BotParams = { ...botParams }
let tempState: TempState = {}

let copiedTraders: CopiedTrader[] = []
let connectedWallet: string | null = null

// ----------------------
// MAIN MENU
// ----------------------
export function setPause() {
    isPaused = true
}

export function getPauseState() {
    return isPaused
}

async function showMainMenu(chatId: number) {
    connectedWallet = ENV.PROXY_WALLET;
    const myBalance = await getMyBalance(connectedWallet)
    await bot.sendMessage(
        chatId,
        `🏠 Main Menu

Connected Wallet: ${connectedWallet || 'Not Connected Wallet'}
My wallet's Balance: ${myBalance}$
Trading Status: ${isPaused ? '⏸️ Paused' : '▶️ Active'}`,

        {
            reply_markup: {
                inline_keyboard: [
                    [{ text: '🔁 Copy Trader', callback_data: 'menu_copy' }],
                    [{ text: '👁 Track Trader', callback_data: 'menu_track' }],
                    [{ text: '⚙️ Settings', callback_data: 'menu_settings' }],
                    [
                        { text: '⏸ Pause', callback_data: 'menu_pause' },
                        { text: '▶ Resume', callback_data: 'menu_resume' },
                    ],
                    [{ text: '📊 Status', callback_data: 'menu_status' }],
                    [{ text: '🕒 History', callback_data: 'menu_history' }],
                ],
            },
        },
    );
}

async function showTradeMenu(chatId: number) {
    // Build recent activity string
    const dataArray = await getTrackingList();
    const recentActivities =
        dataArray.length > 0
            ? dataArray
                .map(
                    (item, index) =>
                        `${index + 1}.\n Tx Date: ${item.date}\n Market Title: ${item.title}\n Trade Type: ${item.tradeType}\n Trade Share Amount: ${item.tradeShareAmount}\n Trade USD Amount: ${item.tradeUSDAmount}$\n Current Price: ${item.currentPrice}$\n`,
                )
                .join('\n')
            : 'No recent activities found.';

    // Send message
    await bot.sendMessage(
        chatId,
        `🏦 Leader Wallet: ${botParams.leaderWallet}

📜 The recent 10 activities: \n
${recentActivities}`,
    );
}

// ----------------------
// STATUS & HISTORY
// ----------------------

async function showStatus(chatId: number) {
    await bot.sendMessage(
        chatId,
        `📊 Bot Status:
Copied Trader Wallet: ${connectedWallet || 'Not connected'}
Mode: ${isPaused ? '⏸️ Paused' : '▶️ Active'}

Settings:
- Fixed Amount: ${botParams.tradeAmountFixed}$
- Trade Rate: ${botParams.tradeRate}%
- Min Amount: ${botParams.minAmount}$
- Max Amount: ${botParams.maxAmount}$
- Rate Trade Way Enable: ${botParams.tradeType}`,
    );
}

async function showHistory(chatId: number) {
    // Replace with actual trade history logic
    const myHistoryDatas: any = await fetchData(
        `https://data-api.polymarket.com/activity?user=${ENV.PROXY_WALLET}&limit=10&offset=0`
    );
    const historyList =
        myHistoryDatas.length > 0
            ? myHistoryDatas
                .map(
                    (item: any, index: any) =>
                        `${index + 1}.\n Tx Date: ${formatTimestamp(Number(item.timestamp) || 0)}\n Market Title: ${item.title}\n Trade Type: ${item.side}\n Trade Share Amount: ${item.size}\n Trade USD Amount: ${item.usdcSize}$\n Price: ${item.price}$\n`,
                )
                .join('\n')
            : 'No recent activities found.';
    await bot.sendMessage(chatId, `🕒 My Recent 10 Copy Trade Histories:\n\n ${historyList}`)
}

async function getTrackingList() {
    // const dataModel = getUserActivityModel(botParams.leaderWallet);
    // const datas = await dataModel.find();
    const datas: UserActivityInterface[] = await fetchData(
        `https://data-api.polymarket.com/activity?user=${botParams.leaderWallet}&limit=10&offset=0`
      );
    const limitedDatas = datas.slice(0, 10);
    return limitedDatas.map((data) => ({
        date: formatTimestamp(data.timestamp || 0),
        title: data.title || '',
        tradeType: data.side || '',
        tradeShareAmount: data.size?.toString() || '',
        tradeUSDAmount: data.usdcSize?.toString() || '',
        currentPrice: data.price?.toString() || '',
    }));
}

function formatTimestamp(timestamp: number): string {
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

// async function checkMyBalance(chatId: number) {
//     let counter = 0;
//     const my_balance = await getMyBalance(ENV.PROXY_WALLET);
//     if (Number(my_balance) < 1) {
//         console.log('⚠️ Your wallet balance is less than 1 USD. Please charge your Proxy wallet.')
//         bot.sendMessage(chatId, '⚠️ Your wallet balance is less than 1 USD. Please charge your Proxy wallet and restart bot.')
//         isPaused = true;
//     }
//     while (!isPaused) {
//         if (Number(my_balance) < 1) {
//             console.log('⚠️ Your wallet balance is less than 1 USD. Please charge your Proxy wallet.')
//             bot.sendMessage(chatId, '⚠️ Your wallet balance is less than 1 USD. Please charge your Proxy wallet and restart bot.')
//             isPaused = true;
//         }
//         console.log(`Checking my balance every seconds.../// my balance : ${my_balance} /// ${counter}sec`)
//         counter++;
//         await new Promise((resolve) => setTimeout(resolve, 1000));
//     }
// }


// ----------------------
// MENU CALLBACKS
// ----------------------

bot.on('callback_query', async (query: CallbackQuery) => {
    const chatId = query.message?.chat.id
    const userId = query.message?.from?.username
    const data = query.data
    if (!chatId || !data) return

    const leaderWalletBalance = await getMyBalance(botParams.leaderWallet)
    const myBalance = await getMyBalance(ENV.PROXY_WALLET)
    switch (data) {
        case 'menu_copy':
            if (Number(myBalance) < 1) {
                bot.sendMessage(chatId, '⚠️ Your wallet balance is less than 1 USD. Please charge your Proxy wallet and restart bot.')
                await showMainMenu(chatId)
                return
            }
            tempState.editing = 'copying'
            if (isPaused) {
                bot.sendMessage(chatId, '⚠️ The copy trade action is paused. Please click the Resume.')
                return
            }
            await bot.sendMessage(chatId, `©️ Copying Wallet Address: ${botParams.leaderWallet}... \n Leader Wallet Balance ${leaderWalletBalance}$`)
            const clobClient = await createClobClient();
            console.log('Bot Parameters  => ', botParams);
            await connectDB();
            tradeMonitor(botParams);
            tradeExecutor(clobClient, botParams, chatId);
            break

        case 'menu_track':
            tempState.editing = 'tracking'
            await bot.sendMessage(chatId, `👁 Leader Wallet Address: ${botParams.leaderWallet} is Tracking...\n Leader Wallet Balance ${leaderWalletBalance}$`)
            tradeMonitor(botParams);
            await showTradeMenu(chatId);
            specialTradeTrack(botParams);
            break

        case 'menu_settings':
            tempParams = { ...botParams }
            tempState = {}
            isPaused = true
            showSettingsMenu(chatId)
            break

        case 'menu_pause':
            isPaused = true
            await bot.sendMessage(chatId, '⏸️ Copy trading paused.')
            await showMainMenu(chatId)
            break

        case 'menu_resume':
            isPaused = false
            await bot.sendMessage(chatId, '▶️ Copy trading resumed.')
            await showMainMenu(chatId)
            // await checkMyBalance(chatId);
            break

        case 'menu_status':
            showStatus(chatId)
            break

        case 'menu_history':
            showHistory(chatId)
            break

        case 'change_leader_wallet':
            await bot.sendMessage(chatId, 'Enter new Leader Wallet Address:')
            tempState.editing = 'leaderWallet'
            break

        case 'change_fixedAmount':
            await bot.sendMessage(chatId, 'Enter new amount fixed:')
            tempState.editing = 'tradeAmountFixed'
            break

        case 'change_min':
            await bot.sendMessage(chatId, 'Enter new minimum amount:')
            tempState.editing = 'minAmount'
            break

        case 'change_max':
            await bot.sendMessage(chatId, 'Enter new maximum amount:')
            tempState.editing = 'maxAmount'
            break

        case 'change_rate':
            await bot.sendMessage(chatId, 'Enter new trade rate:')
            tempState.editing = 'tradeRate'
            break

        case 'change_rateTradeEnable':
            await bot.sendMessage(chatId, 'Rate trade is enable:')
            tempState.editing = 'tradeType'
            break

        case 'save_settings':
            botParams = { ...tempParams }
            tempState = {}
            isPaused = true
            await bot.sendMessage(chatId, '✅ Settings saved.')
            await showMainMenu(chatId)
            break

        case 'cancel_settings':
            tempParams = { ...botParams }
            tempState = {}
            isPaused = true
            await bot.sendMessage(chatId, '❌ Changes canceled.')
            await showMainMenu(chatId)
            break
    }

    bot.answerCallbackQuery(query.id)
})

// ----------------------
// SETTINGS MENU
// ----------------------
function showSettingsMenu(chatId: number): void {
    bot.sendMessage(
        chatId,
        `⚙️ Current Settings:
        1️⃣ Leader Wallet: ${tempParams.leaderWallet}
        2️⃣ Trade fixed Amount: ${tempParams.tradeAmountFixed}$
        3️⃣ Trade Ratio: ${tempParams.tradeRate}%
        4️⃣ Min Amount: ${tempParams.minAmount}$
        5️⃣ Max Amount: ${tempParams.maxAmount}$
        6️⃣ Rate Trading Way Enable: ${tempParams.tradeType}

Choose a parameter to edit or Save/Cancel.`,
        {
            reply_markup: {
                inline_keyboard: [
                    [{ text: 'Leader Wallet Address', callback_data: 'change_leader_wallet' }],
                    [
                        { text: 'Trade Fixed Amount', callback_data: 'change_fixedAmount' },
                        { text: 'Trade Ratio', callback_data: 'change_rate' }
                    ],
                    [
                        { text: 'Rate Trade Enable(true/false)', callback_data: 'change_rateTradeEnable' }
                    ],
                    [
                        { text: 'Min Amount', callback_data: 'change_min' },
                        { text: 'Max Amount', callback_data: 'change_max' }
                    ],
                    [
                        { text: '💾 Save', callback_data: 'save_settings' },
                        { text: '❌ Cancel', callback_data: 'cancel_settings' }
                    ],
                ],
            },
        },
    )
}

bot.setMyCommands([
    { command: 'start', description: 'Start the bot and show main menu' },
    { command: 'copy', description: 'Copy trade a specific wallet' },
    { command: 'track', description: 'Track a wallet (read-only)' },
    { command: 'settings', description: 'Open settings panel' },
    { command: 'pause', description: 'Pause copy trading' },
    { command: 'resume', description: 'Resume copy trading' },
    { command: 'status', description: 'Show current status' },
    { command: 'history', description: 'Show copied trade history' },
])

bot.onText(/\/start/, async (msg: Message) => {
    const chatId = msg.chat.id
    const userId = msg.from?.username
    tempState = {}

    // Simulate wallet connection (replace with real wallet logic)
    connectedWallet = ENV.PROXY_WALLET;
    const myBalance = await getMyBalance(connectedWallet)
    await bot.sendMessage(
        chatId,
        `👋 Welcome to Polymarket Copy Bot!
  
  My wallet is connected: ${connectedWallet}
  My wallet's Balance: ${myBalance}$
  Use the menu below to control your bot.`,
    )

    if (Number(myBalance) < 1) {
        isPaused = true
        bot.sendMessage(chatId, '⚠️ Your wallet balance is less than 1 USD. Please charge your Proxy wallet and restart bot.')
        await showMainMenu(chatId)
        return
    }

    await connectDB();
    await preGetInfo(userId);
    await showMainMenu(chatId);
    // await checkMyBalance(chatId);
})

bot.onText(/\/copy/, async (msg: Message) => {
    const chatId = msg.chat.id
    const userId = msg.from?.username
    const myBalance = await getMyBalance(ENV.PROXY_WALLET)

    if (Number(myBalance) < 1) {
        isPaused = true;
        bot.sendMessage(chatId, '⚠️ Your wallet balance is less than 1 USD. Please charge your Proxy wallet.')
        await showMainMenu(chatId)
        return
    }
    tempState.editing = 'copying'
    const leaderWalletBalance = await getMyBalance(botParams.leaderWallet)
    await bot.sendMessage(chatId, `©️ Copying Wallet Address: ${botParams.leaderWallet}...\n Leader Wallet Balance ${leaderWalletBalance}$`)
    const clobClient = await createClobClient();
    console.log('Bot Parameters  => ', botParams);
    await connectDB();
    tradeMonitor(botParams);
    tradeExecutor(clobClient, botParams, chatId);
})

bot.onText(/\/track/, async (msg: Message) => {
    const chatId = msg.chat.id
    tempState.editing = 'tracking'
    const leaderWalletBalance = await getMyBalance(botParams.leaderWallet)
    await bot.sendMessage(chatId, `👁 Leader Wallet Address: ${botParams.leaderWallet} is Tracking...\n Leader Wallet Balance ${leaderWalletBalance}$`)
    tradeMonitor(botParams);
    await showTradeMenu(chatId);
    specialTradeTrack(botParams);
})

bot.onText(/\/settings/, async (msg: Message) => {
    const chatId = msg.chat.id
    isPaused = true
    tempParams = { ...botParams }
    tempState = {}
    showSettingsMenu(chatId)
})

bot.onText(/\/pause/, async (msg: Message) => {
    const chatId = msg.chat.id
    const userId = msg.from?.username
    isPaused = true
    await bot.sendMessage(chatId, '⏸️ Copy trading paused.')
    await showMainMenu(chatId)
})

bot.onText(/\/resume/, async (msg: Message) => {
    const chatId = msg.chat.id
    const userId = msg.from?.username
    isPaused = false
    await bot.sendMessage(chatId, '▶️ Copy trading resumed.')
    await showMainMenu(chatId)
    // await checkMyBalance(chatId);
})

bot.onText(/\/status/, async (msg: Message) => {
    const chatId = msg.chat.id
    await showStatus(chatId)
})

bot.onText(/\/history/, async (msg: Message) => {
    const chatId = msg.chat.id
    await showHistory(chatId)
})
// ----------------------
// TEXT INPUT HANDLER
// ----------------------
bot.on('message', async (msg: Message) => {
    const chatId = msg.chat.id
    const text = msg.text
    if (!text || !tempState.editing) return

    // Handle settings edits
    if (['leaderWallet', 'slippage', 'minAmount', 'maxAmount', 'tradeRate', 'tradeAmountFixed', 'tradeType'].includes(tempState.editing)) {
        const key = tempState.editing as keyof BotParams

        if (key === 'leaderWallet') {
            tempParams[key] = text.trim()  // string
        } else if (key === 'tradeType') {
            if (text === 'true' || text === 'false') tempParams[key] = text.trim()
            else {
                bot.sendMessage(chatId, `⚠️ Please enter only "true" or "false".`)
                return;
            }
        } else {
            const value = Number(text)
            if (isNaN(value)) {
                bot.sendMessage(chatId, '⚠️ Please enter a valid number.')
                return
            }
            tempParams[key] = value  // number
        }

        tempState.editing = undefined
        bot.sendMessage(chatId, `✅ Updated ${key} to ${text}.`)
        showSettingsMenu(chatId)
        return
    }

    // // Handle copy/tracking wallet input
    // if (tempState.editing === 'copying' || tempState.editing === 'tracking') {
    //     const wallet = text.trim()
    //     const mode = tempState.editing === 'copying' ? 'copy' : 'track'
    //     const leaderWalletBalance = await getMyBalance(wallet)
    //     const existing = copiedTraders.find((t) => t.address === wallet)
    //     if (existing) {
    //         copiedTraders = copiedTraders.filter((t) => t.address !== wallet)
    //         await bot.sendMessage(chatId, `❌ Stopped ${mode}ing ${wallet}.`)
    //     } else {
    //         copiedTraders.push({ address: wallet, mode, active: true })
    //         await bot.sendMessage(chatId, `✅ Now ${mode}ing ${wallet}. \n Leader Wallet Balance: ${leaderWalletBalance}`)
    //     }

    //     tempState.editing = undefined
    //     await showMainMenu(chatId)
    // }
})
