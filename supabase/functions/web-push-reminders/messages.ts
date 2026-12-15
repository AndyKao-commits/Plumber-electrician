export const reminderMessages = {
  morning: [
    '早安師傅，新的一天開始了！到工地準備上工時，記得打卡，今天也平安順利。',
    '師傅早安！帶好工具，也帶上好心情。開始工作前，記得打卡上班喔。',
    '早安！今天的工程一步一步來，上工記得打卡，施工安全擺第一。',
    '新的一天，新的進度！師傅辛苦了，準備上班時別忘了打卡。',
    '早安師傅！吃飽再出發、路上慢慢來，到場上工記得打卡。',
    '早安！把今天的工作穩穩做好就很棒，上工前記得完成打卡。',
    '師傅早！工具準備好，精神也準備好，開始工作時記得打卡喔。',
    '今天也一起加油！早安師傅，上工先打卡，忙碌時也別忘了喝水。',
    '早安！每一份用心都讓工程更好，準備上班時記得打卡，祝今天順利。',
    '師傅早安，新的一天又有新進展！上工記得打卡，做事穩穩來。',
    '早安！先確認工具和防護，再迎接今天的工作，上班記得打卡喔。',
    '早安師傅！今天也照自己的步調把事情做好，開始上工記得打卡。',
  ],
  noon: [
    '中午了，師傅辛苦了！好好吃飯、休息一下，下午再繼續加油。',
    '上午忙完一段了！補充水分、吃飽休息，下午做事更有精神。',
    '午安師傅！先把午餐吃好，讓身體歇一下，下午再穩穩往前。',
    '十二點了，記得照顧自己的肚子！好好休息，下午一起繼續努力。',
    '辛苦一上午了！找個舒服的地方吃飯休息，下午再接著完成進度。',
    '中午充電時間到了！吃點東西、喝點水，休息好了下午再拼。',
    '師傅午安！工作再忙也要吃飯，讓自己喘口氣，下午繼續加油。',
    '上午的努力很實在，中午的休息也很重要！吃飽養精神，下午再出發。',
    '中午了！放鬆肩膀、補充水分，午餐好好吃，下午工作穩穩做。',
    '師傅辛苦了，先休息一下吧！把體力補回來，下午繼續把工程做好。',
    '午安！今天已經努力了半天，留點時間給自己吃飯休息，下午再加油。',
    '十二點提醒：記得吃飯，也記得喝水！好好休息，下午精神滿滿。',
  ],
  evening: [
    '五點了，師傅辛苦了！今天下班時記得打卡，恭喜你又完成一天的努力。',
    '今天辛苦了！準備收工時整理工具，下班別忘了打卡，回家路上注意安全。',
    '又努力了一天，給自己一點肯定！五點了，實際下班時記得打卡喔。',
    '師傅辛苦了！今天的付出都很實在，收工離開前別忘了下班打卡。',
    '五點提醒來了！收尾慢慢來、安全最重要，下班時記得打卡。',
    '今天又往前推進了一步！師傅辛苦了，準備下班時別忘記打卡。',
    '忙碌的一天辛苦了！工具收好、現場確認好，下班記得打卡喔。',
    '五點了！謝謝今天認真工作的你，實際收工時記得打卡，回家好好休息。',
    '師傅，今天也很努力了！離開工地前記得確認收尾，下班別忘了打卡。',
    '又完成一天的努力，辛苦了！準備下班時記得打卡，今晚好好放鬆。',
    '五點了，收工前再確認一下工具與現場！實際下班時記得打卡，平安回家。',
    '今天的努力值得肯定！師傅辛苦了，下班記得打卡，把休息時間留給自己。',
  ],
} as const
export type ReminderSlot = keyof typeof reminderMessages

export function reminderWindow(now: Date): { date: string; slot: ReminderSlot } | null {
  const local = new Date(now.getTime() + 8 * 60 * 60 * 1000)
  const weekday = local.getUTCDay()
  if (weekday === 0 || weekday === 6) return null
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes()
  const slot = minute >= 450 && minute < 455 ? 'morning'
    : minute >= 720 && minute < 725 ? 'noon'
    : minute >= 1020 && minute < 1025 ? 'evening' : null
  return slot ? { date: local.toISOString().slice(0, 10), slot } : null
}

export function reminderPayload(slot: ReminderSlot, index: number, date: string) {
  return {
    title: slot === 'morning' ? '早安，準備上工' : slot === 'noon' ? '中午了，好好休息' : '辛苦了，下班記得打卡',
    body: reminderMessages[slot][index],
    tag: `work-reminder-${date}-${slot}`,
    url: slot === 'noon' ? '/' : '/attendance',
  }
}

// Push endpoints are user input: never send server requests to arbitrary URLs.
export function validPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value)
    return value.length <= 2048 && url.protocol === 'https:' && !url.username && !url.password &&
      !url.port && !url.hash && (
        (url.hostname === 'fcm.googleapis.com' && url.pathname.startsWith('/fcm/send/')) ||
        (/^(?:[a-z0-9-]+\.)?push\.services\.mozilla\.com$/.test(url.hostname) && url.pathname.startsWith('/wpush/')) ||
        (url.hostname === 'web.push.apple.com' && url.pathname.startsWith('/Q'))
      )
  } catch { return false }
}
