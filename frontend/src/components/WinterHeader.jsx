import ChristmasVillage from './ChristmasVillage';

export default function WinterHeader({ children }) {
  return (
    <header className="card winter-banner">
      <ChristmasVillage />
      {children}
    </header>
  );
}
