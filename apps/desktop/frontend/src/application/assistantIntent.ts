import contract from '../../../../../services/platform-api/src/yhcpower_platform/identity_oem/intent_contract.json';
import {intentBoundary,type InputSource} from '../../../../../services/platform-api/src/yhcpower_platform/identity_oem/intent_contract.js';

export function assistantBoundary(message:string,source:InputSource='DAILY'){
  return intentBoundary(contract,message,source);
}
export const quantityUnits=contract.fields;
