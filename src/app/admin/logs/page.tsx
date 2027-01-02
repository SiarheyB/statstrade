'use client';

import { useI18n } from "@/lib/i18n/provider";
import { LogFilters } from './components/LogFilters';
import type { LogFilters as LogFilterValues } from '@/lib/log.service';
import { LogTable, type LogRow } from './components/LogTable';
import { Pagination } from './components/Pagination';
import { DeleteModal } from './components/DeleteModal';
import AdminErrors from '@/components/AdminErrors';
import { useState, useEffect, useCallback } from 'react';
import clsx from 'clsx';
import { Trash2 } from 'lucide-react';

type Tab = 'logs' | 'errors';

// Собираем query-string из page/limit/filters, отбрасывая пустые значения.
function buildQuery(page: number, limit: number, filters: LogFilterValues): string {
  const params = new URLSearchParams();
  params.set('page', String(page));
  params.set('limit', String(limit));
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null || value === '') continue;
    if (value instanceof Date) {
      params.set(key, value.toISOString());
    } else {
      params.set(key, String(value));
    }
  }
  return params.toString();
}

const TABS: { key: Tab; label: string; english: string }[] = [
  { key: 'logs', label: 'Логи импорта', english: 'Import logs' },
  { key: 'errors', label: 'Логи ошибок', english: 'Error logs' },
];

export default function LogsPage() {
  const en = useI18n().locale === "en";
  const [tab, setTab] = useState<Tab>('logs');
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [filters, setFilters] = useState<LogFilterValues>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteIds, setDeleteIds] = useState<string[]>([]);
  const [deleteAll, setDeleteAll] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteSuccess, setDeleteSuccess] = useState<boolean>(false);

  const fetchLogs = useCallback((signal?: AbortSignal) => {
    return fetch(`/api/admin/logs?${buildQuery(page, limit, filters)}`, { signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Ошибка загрузки логов (${res.status})`);
        const result = await res.json();
        if (signal?.aborted) return;
        setError(null);
        setLogs(result.data ?? []);
        setTotal(result.total ?? 0);
      })
      .catch((err) => {
        if (signal?.aborted) return;
        setError(en ? 'Could not load logs.' : err.message || 'Не удалось загрузить логи');
        console.error('Error fetching logs:', err);
      })
      .finally(() => {
        if (!signal?.aborted) setLoading(false);
      });
  }, [page, limit, filters, en]);

  useEffect(() => {
    if (tab !== 'logs') return;
    const controller = new AbortController();
    void fetchLogs(controller.signal);
    return () => controller.abort();
  }, [fetchLogs, tab]);

  const handlePageChange = (newPage: number) => {
    if (newPage !== page) setLoading(true);
    setPage(newPage);
  };

  const handleLimitChange = (newLimit: number) => {
    if (newLimit !== limit || page !== 1) setLoading(true);
    setLimit(newLimit);
    setPage(1); // сброс на первую страницу при смене лимита
  };

  const handleFiltersChange = (newFilters: LogFilterValues) => {
    setLoading(true);
    setFilters(newFilters);
    setPage(1); // сброс на первую страницу при смене фильтров
  };

  const handleDelete = (ids: string[]) => {
    setDeleteIds(ids);
    setDeleteAll(false);
    setDeleteError(null);
    setDeleteSuccess(false);
    setDeleteModalOpen(true);
  };

  const handleDeleteAll = () => {
    setDeleteIds([]);
    setDeleteAll(true);
    setDeleteError(null);
    setDeleteSuccess(false);
    setDeleteModalOpen(true);
  };

  const handleConfirmDelete = async () => {
    setDeleteError(null);
    setDeleteSuccess(false);
    try {
      const res = await fetch('/api/admin/logs', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: deleteAll ? JSON.stringify({ all: true }) : JSON.stringify({ ids: deleteIds }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Ошибка удаления (${res.status})`);
      }
      setDeleteSuccess(true);
      await fetchLogs();
      setDeleteModalOpen(false);
      setDeleteIds([]);
      setDeleteAll(false);
    } catch (err) {
      setDeleteError(en ? "Could not delete logs." : (err as Error).message || 'Не удалось удалить логи');
      console.error('Error deleting logs:', err);
    }
  };

  const handleCancelDelete = () => {
    setDeleteIds([]);
    setDeleteAll(false);
    setDeleteModalOpen(false);
    setDeleteError(null);
    setDeleteSuccess(false);
  };

  return (
    <div className="p-6">
      {/* Tabs */}
      <div className="flex items-center gap-1 mb-6 border-b border-border">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={clsx(
              'px-4 py-2.5 text-sm font-medium transition-colors relative',
              tab === t.key
                ? 'text-accent'
                : 'text-muted hover:text-fg',
            )}
          >
            {en ? t.english : t.label}
            {tab === t.key && (
              <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-accent rounded-full" />
            )}
          </button>
        ))}
      </div>

      {tab === 'logs' ? (
        <>
          {loading && logs.length === 0 && total === 0 ? (
            <p className="text-muted">{en ? "Loading…" : "Загрузка..."}</p>
          ) : (
            <>
              {error && (
                <div className="bg-red-50 border-l-4 border-red-500 text-red-700 p-4 mb-6">
                  <p>{error}</p>
                </div>
              )}

              <div className="flex items-center justify-between gap-4 mb-4">
                <LogFilters filters={filters} onChange={handleFiltersChange} />
                {total > 0 && (
                  <button
                    onClick={handleDeleteAll}
                    className="shrink-0 px-3 py-2 text-sm font-medium text-loss border border-loss/40 rounded-md hover:bg-loss/10 transition-colors inline-flex items-center gap-1.5"
                  >
                    <Trash2 size={14} />
                    {en ? "Clear all" : "Очистить всё"}
                  </button>
                )}
              </div>

              <LogTable logs={logs} loading={loading} onDelete={handleDelete} />

              <div className="mt-4 flex justify-between items-center">
                <p className="text-sm text-muted">
                  {en ? `Showing ${logs.length} of ${total} entries` : `Показано ${logs.length} из ${total} записей`}
                </p>
                <Pagination
                  page={page}
                  limit={limit}
                  total={total}
                  onPageChange={handlePageChange}
                  onLimitChange={handleLimitChange}
                />
              </div>

              <DeleteModal
                open={deleteModalOpen}
                onClose={handleCancelDelete}
                onConfirm={handleConfirmDelete}
                deletingIds={deleteIds}
                deleteAll={deleteAll}
                totalCount={total}
                error={deleteError}
                success={deleteSuccess}
              />
            </>
          )}
        </>
      ) : (
        <AdminErrors />
      )}
    </div>
  );
}