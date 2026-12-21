// Shared broker-account fixtures (wire-shaped). Pure data, no runtime imports.
import type { BrokerAccountDto, BrokerAccountsDto } from '../api.broker.types';
import type { Route } from './fetchStub';

export function brokerAccount(over: Partial<BrokerAccountDto> = {}): BrokerAccountDto {
  return {
    id: 3, nickname: 'Main US', platform: 'meritz', accountLast4: '5678', fields: { macAddress: '00-11-22-33-44-55' },
    hasSecret: { appKey: true, appSecret: true }, lastCheck: null, lastCheckAt: null,
    createdAt: '2026-12-20T14:00:00.000Z', updatedAt: '2026-12-20T14:00:00.000Z', ...over,
  };
}

export function accountsList(over: Partial<BrokerAccountsDto> = {}): BrokerAccountsDto {
  return {
    storable: true,
    platforms: [{
      id: 'meritz',
      credentials: [
        { key: 'appKey', labelKey: 'settings.accounts.field.meritz.appKey', secret: true, maxLength: 256, unique: true },
        { key: 'appSecret', labelKey: 'settings.accounts.field.meritz.appSecret', secret: true, maxLength: 256, unique: false },
        { key: 'macAddress', labelKey: 'settings.accounts.field.meritz.macAddress', secret: false, maxLength: 64, unique: false },
      ],
    }],
    accounts: [brokerAccount()],
    ...over,
  };
}

/** The list route: a whole answer, or only its accounts (`accountsRoute([])` is a server with no stored account). */
export function accountsRoute(list: BrokerAccountsDto | BrokerAccountDto[] = accountsList()): Route {
  return { url: '/api/broker/accounts', json: Array.isArray(list) ? accountsList({ accounts: list }) : list };
}
