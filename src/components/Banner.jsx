import '../styles/app.css';

/** Connection-lost banner; renders nothing unless `connectionLost`. */
export default function Banner({ connectionLost = false }) {
  if (!connectionLost) return null;
  return (
    <div className="banner" role="alert">
      Connection to the API was lost. Retrying every 5 seconds; showing the last loaded data.
    </div>
  );
}
