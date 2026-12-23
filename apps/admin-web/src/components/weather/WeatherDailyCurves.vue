<script setup lang="ts">
import SharedWeatherDailyCurves from '../../../../../packages/ui-components/src/weather/WeatherDailyCurves.vue';
import type {WeatherCoverage} from '../../api/weatherResource';
const props=defineProps<{year:number;month:number;fieldLabel:string;unit:string;values:readonly (number|null)[];coverage:readonly WeatherCoverage[]}>();
</script><template><SharedWeatherDailyCurves v-bind="props" /></template>
