interface LoadingNoticeProps {
  message: string;
}

export function LoadingNotice({ message }: LoadingNoticeProps) {
  return <div className="notice">{message}</div>;
}

interface ErrorNoticeProps {
  title: string;
  message: string;
  onRetry?: () => void;
}

export function ErrorNotice({ title, message, onRetry }: ErrorNoticeProps) {
  return (
    <div className="error-notice">
      <strong>{title}</strong>
      <p>{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}
