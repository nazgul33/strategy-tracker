import type { MsgEntry } from './i18n'

/** The lines of a server that may not have the database: the refused one, and the one that lost its lock while running. */
export const SERVER_CATALOG = {
  'server-second-idle': {
    en: 'Another server is already running on database {name}. One database takes one server. This server is idle; stop the other one and restart this one.',
    ko: '데이터베이스 {name}에서 이미 다른 서버가 실행 중입니다. 데이터베이스 하나에는 서버 하나만 실행합니다. 이 서버는 대기 중입니다. 다른 서버를 중지한 뒤 이 서버를 다시 시작해 주세요.',
  },
  'server-lock-lost': {
    en: 'This server stopped: another server took database {name}.',
    ko: '이 서버는 중지되었습니다: 다른 서버가 데이터베이스 {name}을(를) 가져갔습니다.',
  },
} satisfies Record<string, MsgEntry>
