import createMDX from '@next/mdx';
import { withBetterEditor } from 'better-editor/next';
import type { NextConfig } from 'next';

const config: NextConfig = {
  pageExtensions: ['ts', 'tsx', 'md', 'mdx'],
};

const withMDX = createMDX({});

export default withBetterEditor(withMDX(config));
