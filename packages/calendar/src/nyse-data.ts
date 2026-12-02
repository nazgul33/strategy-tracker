export interface Holiday { date: string; en: string; ko: string }
export interface EarlyClose { date: string; et: string }

export interface YearData {
  holidays: Holiday[];
  earlyCloses: EarlyClose[];
}

export const NYSE_YEARS: Record<string, YearData> = {
  '2024': {
    holidays: [
      { date: '2024-01-01', en: "New Year's Day", ko: '신년' },
      { date: '2024-01-15', en: 'Martin Luther King Jr. Day', ko: '마틴 루터 킹 데이' },
      { date: '2024-02-19', en: "Presidents' Day", ko: '대통령의 날' },
      { date: '2024-03-29', en: 'Good Friday', ko: '성 금요일' },
      { date: '2024-05-27', en: 'Memorial Day', ko: '메모리얼 데이' },
      { date: '2024-06-19', en: 'Juneteenth', ko: '준틴스' },
      { date: '2024-07-04', en: 'Independence Day', ko: '독립기념일' },
      { date: '2024-09-02', en: 'Labor Day', ko: '노동절' },
      { date: '2024-11-28', en: 'Thanksgiving', ko: '추수감사절' },
      { date: '2024-12-25', en: 'Christmas', ko: '크리스마스' },
    ],
    earlyCloses: [
      { date: '2024-07-03', et: '13:00' },
      { date: '2024-11-29', et: '13:00' },
      { date: '2024-12-24', et: '13:00' },
    ],
  },
  '2025': {
    holidays: [
      { date: '2025-01-01', en: "New Year's Day", ko: '신년' },
      { date: '2025-01-09', en: 'Day of Mourning (Jimmy Carter)', ko: '국가 애도의 날' },
      { date: '2025-01-20', en: 'Martin Luther King Jr. Day', ko: '마틴 루터 킹 데이' },
      { date: '2025-02-17', en: "Presidents' Day", ko: '대통령의 날' },
      { date: '2025-04-18', en: 'Good Friday', ko: '성 금요일' },
      { date: '2025-05-26', en: 'Memorial Day', ko: '메모리얼 데이' },
      { date: '2025-06-19', en: 'Juneteenth', ko: '준틴스' },
      { date: '2025-07-04', en: 'Independence Day', ko: '독립기념일' },
      { date: '2025-09-01', en: 'Labor Day', ko: '노동절' },
      { date: '2025-11-27', en: 'Thanksgiving', ko: '추수감사절' },
      { date: '2025-12-25', en: 'Christmas', ko: '크리스마스' },
    ],
    earlyCloses: [
      { date: '2025-07-03', et: '13:00' },
      { date: '2025-11-28', et: '13:00' },
      { date: '2025-12-24', et: '13:00' },
    ],
  },
  '2026': {
    holidays: [
      { date: '2026-01-01', en: "New Year's Day", ko: '신년' },
      { date: '2026-01-19', en: 'Martin Luther King Jr. Day', ko: '마틴 루터 킹 데이' },
      { date: '2026-02-16', en: "Presidents' Day", ko: '대통령의 날' },
      { date: '2026-04-03', en: 'Good Friday', ko: '성 금요일' },
      { date: '2026-05-25', en: 'Memorial Day', ko: '메모리얼 데이' },
      { date: '2026-06-19', en: 'Juneteenth', ko: '준틴스' },
      { date: '2026-07-03', en: 'Independence Day (Observed)', ko: '독립기념일' },
      { date: '2026-09-07', en: 'Labor Day', ko: '노동절' },
      { date: '2026-11-26', en: 'Thanksgiving', ko: '추수감사절' },
      { date: '2026-12-25', en: 'Christmas', ko: '크리스마스' },
    ],
    earlyCloses: [
      { date: '2026-11-27', et: '13:00' },
      { date: '2026-12-24', et: '13:00' },
    ],
  },
  '2027': {
    holidays: [
      { date: '2027-01-01', en: "New Year's Day", ko: '신년' },
      { date: '2027-01-18', en: 'Martin Luther King Jr. Day', ko: '마틴 루터 킹 데이' },
      { date: '2027-02-15', en: "Presidents' Day", ko: '대통령의 날' },
      { date: '2027-03-26', en: 'Good Friday', ko: '성 금요일' },
      { date: '2027-05-31', en: 'Memorial Day', ko: '메모리얼 데이' },
      { date: '2027-06-18', en: 'Juneteenth (Observed)', ko: '준틴스' },
      { date: '2027-07-05', en: 'Independence Day (Observed)', ko: '독립기념일' },
      { date: '2027-09-06', en: 'Labor Day', ko: '노동절' },
      { date: '2027-11-25', en: 'Thanksgiving', ko: '추수감사절' },
      { date: '2027-12-24', en: 'Christmas (Observed)', ko: '크리스마스' },
    ],
    earlyCloses: [
      { date: '2027-11-26', et: '13:00' },
    ],
  },
  '2028': {
    holidays: [
      { date: '2028-01-17', en: 'Martin Luther King Jr. Day', ko: '마틴 루터 킹 데이' },
      { date: '2028-02-21', en: "Presidents' Day", ko: '대통령의 날' },
      { date: '2028-04-14', en: 'Good Friday', ko: '성 금요일' },
      { date: '2028-05-29', en: 'Memorial Day', ko: '메모리얼 데이' },
      { date: '2028-06-19', en: 'Juneteenth', ko: '준틴스' },
      { date: '2028-07-04', en: 'Independence Day', ko: '독립기념일' },
      { date: '2028-09-04', en: 'Labor Day', ko: '노동절' },
      { date: '2028-11-23', en: 'Thanksgiving', ko: '추수감사절' },
      { date: '2028-12-25', en: 'Christmas', ko: '크리스마스' },
    ],
    earlyCloses: [
      { date: '2028-11-24', et: '13:00' },
    ],
  },
};
