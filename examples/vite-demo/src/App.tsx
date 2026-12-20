import { Button } from './components/Button';
import { Card } from './components/Card';
import { Dashboard } from './components/Dashboard';
import WhatsNew from './content/whats-new.mdx';
import { features } from './data';

export function App() {
  return (
    <main>
      <nav className="nav">
        <strong>Ledgerly</strong>
        <a href="#features">Features</a>
        <a href="#activity">Activity</a>
        <a href="#dashboard">Dashboard</a>
      </nav>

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
        <p className="trial">
          <span className="sr-only">Pricing: </span>
          Free for 30 days, then $12 a month per seat.
        </p>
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

      <section className="activity" id="activity">
        <h2>Recent activity</h2>
        <ul className="activity-list">
          <li>Invoice 1042 was paid in full</li>
          <li>A reminder went out to Northwind</li>
          <li>Three recurring invoices were created</li>
          <li>Invoice 1038 is seven days overdue</li>
          <li>Your accountant was invited to the workspace</li>
          <li>The March report is ready to download</li>
          <li>Invoice 1035 was viewed by the customer</li>
          <li>A new payment method was added</li>
        </ul>
      </section>

      <Dashboard />

      <footer className="footer">
        <p>&copy; 2026 Ledgerly, Inc. All rights reserved.</p>
      </footer>
    </main>
  );
}
