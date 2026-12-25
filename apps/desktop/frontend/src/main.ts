import { createApp } from "vue";
import App from "./App.vue";
import "./styles.css";
import {invoke,isTauri} from '@tauri-apps/api/core';
import {enableDesktopTiming} from './application/desktopPerformance';
import {isWebEdition} from './application/webEdition';
import {useSiteLogo} from '../../../../packages/ui-components/src/proposal-preview/proposalBrand';

if(isTauri())void enableDesktopTiming(events=>invoke<boolean>('trace_desktop_performance',{events}));
if(isWebEdition())void useSiteLogo('/brand/proposal-logo.jpg');
createApp(App).mount("#app");
