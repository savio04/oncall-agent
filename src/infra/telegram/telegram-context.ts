import type { Context } from "grammy"

/** A Telegram inline button, described as data. */
export interface Button {
  text: string
  data: string
}

export interface SessionKey {
  chatId: number
  /** Telegram topic; 0 when the chat does not use topics. */
  threadId: number
}

/** One session per topic: outside topics (private chat, plain group) the id is 0. */
export function sessionKeyOf(context: Context): SessionKey {
  const message = context.msg

  return {
    chatId: context.chat!.id,
    threadId:
      message?.is_topic_message && message.message_thread_id
        ? message.message_thread_id
        : 0,
  }
}

export function threadOptions(threadId: number) {
  return threadId ? { message_thread_id: threadId } : {}
}

export function toInlineKeyboard(buttons: Button[][]) {
  return {
    inline_keyboard: buttons.map((row) =>
      row.map((button) => ({
        text: button.text,
        callback_data: button.data,
      })),
    ),
  }
}
