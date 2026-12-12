import { InviteForm } from '../../components/Counter';
import { Section } from '../../components/Section';
import { loadTeam } from '../../lib/data';

export default async function Dashboard() {
  const team = await loadTeam();

  return (
    <>
      <header className="hero">
        <h1>Welcome back, {team.owner}</h1>
        <p className="lead">Here is a comprehensive overview of everything happening in your workspace.</p>
      </header>

      <Section title="Your team" intro="Manage the people who have access to your workspace.">
        <ul className="members">
          {team.members.map((member) => (
            <li key={member}>{member}</li>
          ))}
        </ul>
        <InviteForm seats={team.seats} />
      </Section>
    </>
  );
}
