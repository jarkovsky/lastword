import createMDX from '@next/mdx';
import { withLastWord } from 'lastword/next';
import type { NextConfig } from 'next';

const config: NextConfig = {
  pageExtensions: ['ts', 'tsx', 'md', 'mdx'],
};

const withMDX = createMDX({});

export default withLastWord(withMDX(config));
