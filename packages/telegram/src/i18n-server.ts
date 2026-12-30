import type { MsgEntry } from './i18n'

/** The lines of a server that may not have the database: the refused one, and the one that lost its lock while running. */
export const SERVER_CATALOG = {
  'server-second-idle': {
    en: 'Another server is already running on database {name}. One database takes one server. This server ({host}) is idle. If it should not use this database, stop it and give it a database of its own. If it is the right one, stop the other server, then restart this one.',
    ko: '데이터베이스 {name}에서 이미 다른 서버가 실행 중입니다. 데이터베이스 하나에는 서버 하나만 실행합니다. 이 서버({host})는 대기 중입니다. 이 서버가 이 데이터베이스를 쓰면 안 된다면, 이 서버를 중지하고 별도의 데이터베이스를 지정해 주세요. 이 서버가 맞다면, 다른 서버를 중지한 뒤 이 서버를 다시 시작해 주세요.',
  },
  'server-lock-lost': {
    en: 'This server ({host}) stopped: another server took database {name}.',
    ko: '이 서버({host})는 중지되었습니다: 다른 서버가 데이터베이스 {name}을(를) 가져갔습니다.',
  },
} satisfies Record<string, MsgEntry>
