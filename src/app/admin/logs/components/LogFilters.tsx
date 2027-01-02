import { useI18n } from "@/lib/i18n/provider";
import { useState } from 'react';
import type { LogFilters as LogFilterValues, LogLevel } from '@/lib/log.service';

export const LogFilters: React.FC<{
  filters: LogFilterValues;
  onChange: (newFilters: LogFilterValues) => void;
}> = ({ filters, onChange }) => {
  const en = useI18n().locale === "en";
  const [module, setModule] = useState(filters.module || '');
  const [accountId, setAccountId] = useState(filters.accountId || '');
  const [eventType, setEventType] = useState(filters.eventType || '');
  const [level, setLevel] = useState<LogLevel | ''>(filters.level ?? '');
  const [search, setSearch] = useState(filters.search || '');
  const [startDate, setStartDate] = useState(filters.startDate ? new Date(filters.startDate) : null);
  const [endDate, setEndDate] = useState(filters.endDate ? new Date(filters.endDate) : null);

  const handleChange = () => {
    onChange({
      module: module || undefined,
      accountId: accountId || undefined,
      eventType: eventType || undefined,
      level: level || undefined,
      search: search || undefined,
      startDate: startDate ? new Date(startDate) : undefined,
      endDate: endDate ? new Date(endDate) : undefined,
    });
  };

  return (
    <div className="card space-y-4 p-6">
      <h2 className="text-lg font-semibold mb-2">{en ? "Log filters" : "Фильтры логов"}</h2>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <div>
          <label className="block text-sm font-medium mb-1 text-muted">{en ? "Module" : "Модуль"}</label>
          <input
            type="text"
            value={module}
            onChange={(e) => setModule(e.target.value)}
            className="input-base w-full"
            placeholder={en ? "e.g. import" : "Например: import"}
          />
        </div>

        <div>
          <label className="block text-sm font-medium mb-1 text-muted">{en ? "Account ID" : "ID аккаунта"}</label>
          <input
            type="text"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="input-base w-full"
            placeholder={en ? "e.g. acc_123" : "Например: acc_123"}
          />
        </div>

        <div>
          <label className="block text-sm font-medium mb-1 text-muted">{en ? "Event type" : "Тип события"}</label>
          <input
            type="text"
            value={eventType}
            onChange={(e) => setEventType(e.target.value)}
            className="input-base w-full"
            placeholder={en ? "e.g. FILE_RECEIVED" : "Например: FILE_RECEIVED"}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:gap-4">
        <div>
          <label className="block text-sm font-medium mb-1 text-muted">{en ? "Log level" : "Уровень лога"}</label>
          <select
            value={level}
            onChange={(e) => setLevel(e.target.value as LogLevel | '')}
            className="input-base w-full"
          >
            <option value="">{en ? "All levels" : "Все уровни"}</option>
            <option value="info">{en ? "Info" : "Информация"}</option>
            <option value="warn">{en ? "Warning" : "Предупреждение"}</option>
            <option value="error">{en ? "Error" : "Ошибка"}</option>
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium mb-1 text-muted">{en ? "Search" : "Поиск"}</label>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input-base w-full"
            placeholder={en ? "Search messages…" : "Поиск в сообщениях..."}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:gap-4 pt-4 border-t border-border">
        <div>
          <label className="block text-sm font-medium mb-1 text-muted">{en ? "Start date" : "Дата с"}</label>
          <input
            type="date"
            value={startDate ? startDate.toISOString().split('T')[0] : ''}
            onChange={(e) => {
              if (e.target.value) setStartDate(new Date(e.target.value));
              else setStartDate(null);
            }}
            className="input-base w-full"
          />
        </div>

        <div>
          <label className="block text-sm font-medium mb-1 text-muted">{en ? "End date" : "Дата по"}</label>
          <input
            type="date"
            value={endDate ? endDate.toISOString().split('T')[0] : ''}
            onChange={(e) => {
              if (e.target.value) setEndDate(new Date(e.target.value));
              else setEndDate(null);
            }}
            className="input-base w-full"
          />
        </div>
      </div>

      <div className="flex justify-end mt-4 space-x-2">
        <button
          type="button"
          onClick={() => {
            setModule('');
            setAccountId('');
            setEventType('');
            setLevel('');
            setSearch('');
            setStartDate(null);
            setEndDate(null);
            onChange({
              module: undefined,
              accountId: undefined,
              eventType: undefined,
              level: undefined,
              search: undefined,
              startDate: undefined,
              endDate: undefined,
            });
          }}
          className="px-4 py-2 rounded bg-surface-2 text-fg hover:bg-border transition-colors"
        >
          {en ? "Reset" : "Сбросить"}
        </button>

        <button
          type="button"
          onClick={handleChange}
          className="px-4 py-2 rounded bg-accent text-white hover:opacity-90 transition-colors"
        >
          {en ? "Apply filters" : "Применить фильтры"}
        </button>
      </div>
    </div>
  );
};