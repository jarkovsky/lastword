import { PlanCard } from '../components/PlanCard';
import WhatsNew from '../content/whats-new.mdx';
import { Section } from '../components/Section';
import { plans } from '../lib/data';

export default function Home() {
  return (
    <>
      <header className="hero">
        <h1>Revolutionize the way you get paid</h1>
        <p className="lead">
          Ledgerly is a game-changing invoicing platform that seamlessly empowers modern teams to streamline their
          billing and unlock their full potential.
        </p>
        <p className="trial">
          <span className="sr-only">Trial: </span>
          Try every plan for 14 days before you pay.
        </p>
      </header>

      <Section title="Simple, transparent pricing" intro="Choose the plan that best fits your unique needs.">
        <div className="grid">
          {plans.map((plan) => (
            <PlanCard key={plan.name} plan={plan} />
          ))}
        </div>
      </Section>

      <section className="prose">
        <WhatsNew />
      </section>
    </>
  );
}
