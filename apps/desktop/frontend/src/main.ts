import { createApp } from "vue";
import App from "./App.vue";
import "./styles.css";
import {invoke,isTauri} from '@tauri-apps/api/core';
import {enableDesktopTiming} from './application/desktopPerformance';
import {isWebEdition} from './application/webEdition';
import {defaultDesktopBrandName,siteLogo} from './application/desktopBrand';
import {useSiteBrand} from '../../../../packages/ui-components/src/proposal-preview/proposalBrand';

if(isTauri())void enableDesktopTiming(events=>invoke<boolean>('trace_desktop_performance',{events}));
if(isWebEdition())void useSiteBrand(defaultDesktopBrandName,siteLogo??'/brand/proposal-logo.jpg');
createApp(App).mount("#app");
