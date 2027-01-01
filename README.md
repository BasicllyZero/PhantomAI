# PhantomAI

A chat app where the replies come from the owner.

## Run
    ADMIN_CODE='your secret code' npm start
Then open http://localhost:3000

Set `ADMIN_CODE` and `SAVE_KEY` (a long random string that never changes) on your host. Never commit them.
Chats and files live in memory, so they are cleared when the server restarts.

## Real AI mode
Set `HIAPI_KEY` on your host. Optional: `HIAPI_MODEL` (default `deepseek-v4.1-flash`) and `AI_DAILY_LIMIT` (default 300).
