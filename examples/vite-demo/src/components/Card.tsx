interface CardProps {
  title: string;
  body: string;
}

export function Card({ title, body }: CardProps) {
  return (
    <article className="card">
      <h3>{title}</h3>
      <p>{body}</p>
      <a className="card-link" href="#features">
        Learn more<span className="sr-only"> about {title.toLowerCase()}</span>
      </a>
    </article>
  );
}
