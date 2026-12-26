import { registerRootComponent } from 'expo';
import { createElement } from 'react';
import App from './App';
import { platformDeps } from './src/platform';

const deps = platformDeps();

registerRootComponent(() => createElement(App, { deps }));
