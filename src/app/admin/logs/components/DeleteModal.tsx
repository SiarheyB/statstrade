import { useI18n } from "@/lib/i18n/provider";

interface DeleteModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  deletingIds: string[];
  deleteAll?: boolean;
  totalCount?: number;
  error?: string | null;
  success?: boolean;
}

export const DeleteModal: React.FC<DeleteModalProps> = ({
  open,
  onClose,
  onConfirm,
  deletingIds,
  deleteAll,
  error,
  success,
}) => {
  const en = useI18n().locale === "en";
  if (!open && !success) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div className="flex min-h-full items-center justify-center p-4">
        {/* Overlay */}
        <div
          className="fixed inset-0 bg-black/50 transition-opacity"
          onClick={onClose}
        />

        {/* Modal */}
        <div className="relative w-full max-w-md bg-surface rounded-lg shadow-xl border border-border">
          <div className="p-6">
            {success ? (
              <>
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-profit/15">
                  <svg
                    className="h-6 w-6 text-profit"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M5 13l4 4L19 7"
                    />
                  </svg>
                </div>
                <h3 className="mt-4 text-center text-lg font-medium text-fg">
                  {en ? "Deletion complete" : "Успешно удалено"}
                </h3>
                <p className="mt-2 text-center text-sm text-muted">
                  {deleteAll
                    ? (en ? "All entries deleted" : "Удалены все записи")
                    : (en ? `Entries deleted: ${deletingIds.length}` : `Удалено записей: ${deletingIds.length}`)}
                </p>
              </>
            ) : (
              <>
                <h3 className="text-lg font-medium text-fg">
                  {deleteAll ? (en ? 'Clear all logs' : 'Очистка всех логов') : (en ? 'Delete logs' : 'Удаление логов')}
                </h3>
                <p className="mt-2 text-sm text-muted">
                  {en ? (
                    <>Delete <strong>{deleteAll ? "all" : deletingIds.length}</strong> log entries? This cannot be undone.</>
                  ) : deleteAll ? (
                    <>Вы уверены, что хотите удалить <strong>все</strong> записи логов? Это действие нельзя отменить.</>
                  ) : (
                    <>Вы уверены, что хотите удалить <strong>{deletingIds.length}</strong>
                    {' '}
                    записей? Это действие нельзя отменить.</>
                  )}
                </p>
              </>
            )}

            {error && (
              <div className="mt-4 p-3 bg-loss/10 border border-loss/20 rounded text-loss text-sm">
                {error}
              </div>
            )}

            <div className="mt-6 flex justify-end space-x-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-muted bg-surface border border-border rounded-md hover:bg-surface-2"
              >
                {success ? (en ? 'Close' : 'Закрыть') : (en ? 'Cancel' : 'Отмена')}
              </button>

              {!success && (
                <button
                  type="button"
                  onClick={onConfirm}
                  className="px-4 py-2 text-sm font-medium text-white bg-loss border border-transparent rounded-md hover:opacity-90"
                >
                  {deleteAll ? (en ? 'Clear all' : 'Очистить всё') : (en ? 'Delete' : 'Удалить')}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};