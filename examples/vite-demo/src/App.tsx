import { Button } from './components/Button';
import { Card } from './components/Card';
import { Dashboard } from './components/Dashboard';
import WhatsNew from './content/whats-new.mdx';
import { features } from './data';

export function App() {
  return (
    <main>
      <header className="hero">
        <span className="eyebrow">Introducing Ledgerly 2.0</span>
        <h1>Unlock the power of seamless invoicing</h1>
        <p className="lead">
          Elevate your workflow with our cutting-edge, AI-powered platform that empowers teams to get paid faster
          than ever before.
        </p>
        <div className="actions">
          <Button>Get started</Button>
          <Button variant="ghost">Learn more</Button>
        </div>
        <p className="fine">
          Read the <a href="#docs">documentation</a> or <strong>talk to sales</strong> to learn more.
        </p>
      </header>

      <section className="features" id="features">
        <h2>Everything you need to succeed</h2>
        <div className="grid">
          {features.map((feature) => (
            <Card key={feature.title} title={feature.title} body={feature.body} />
          ))}
        </div>
      </section>

      <section className="prose">
        <WhatsNew />
      </section>

      <Dashboard />

      <footer className="footer">
        <p>&copy; 2026 Ledgerly, Inc. All rights reserved.</p>
      </footer>
    </main>
  );
}
