export default function HomeLoading() {
  return (
    <div className="home" aria-busy="true" aria-label="Loading your home screen">
      <div className="card hero skeleton" />
      <div className="grid">
        <div className="card skeleton" />
        <div className="card skeleton" />
      </div>
    </div>
  );
}
