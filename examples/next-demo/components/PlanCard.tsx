import type { Plan } from '../lib/data';

export function PlanCard({ plan }: { plan: Plan }) {
  return (
    <article className="card">
      <h3>{plan.name}</h3>
      <div className="price">
        {plan.price}
        <span className="per"> per month</span>
      </div>
      <p>{plan.pitch}</p>
      <a className="button" href="/dashboard">
        {plan.cta}
      </a>
      <p className="fine">No credit card required.</p>
    </article>
  );
}
