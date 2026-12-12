import type { ButtonHTMLAttributes } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'ghost';
}

export function Button({ variant = 'primary', children, ...rest }: ButtonProps) {
  return (
    <button className={`button button-${variant}`} {...rest}>
      {children}
    </button>
  );
}
