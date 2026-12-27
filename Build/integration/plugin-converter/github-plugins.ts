import type { PluginInfo } from './types';

export const LOON_PLUGINS_BASE = 'https://raw.githubusercontent.com/devchristian1337/loon-plugins/refs/heads/main';
export const LOON_ADBLOCK_PLUGINS: PluginInfo[] = ['X', 'Tinder'].map(name => ({
  name,
  url: `${LOON_PLUGINS_BASE}/Plugins/${name}.lpx`,
  extension: 'lpx',
}));

// XinG9 provides native subscriptions but does not grant permission to mirror them.
export const XING9_SUBSCRIPTIONS = [
  'PizzaHut', 'RT-MART', 'Dianping', 'Maoyan', 'Atour', 'Hilton', 'BTG-Homeinns', 'Jin-Jiang-Hotels',
].map(repo => {
  const file = repo === 'Jin-Jiang-Hotels' ? 'Jin%20Jiang%20Hotels' : repo;
  return `https://raw.githubusercontent.com/xingjiu29/${repo}/main/${file}.sgmodule`;
});

export const LOON_PLUGINS_LICENSE = `MIT License

Copyright (c) 2025-2026 devchristian1337

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;
