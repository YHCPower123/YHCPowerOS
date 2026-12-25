import {Vector3} from './vendor/three.module.js';
const forward=new Vector3();
const cameraPosition=new Vector3();

/** Match the clip interval to the scene's depth along this particular view.
 * Keep some margin for lens motion and near-plane intersections when orbiting inside the bounds.
 */
export function fitSceneClipPlanes(camera,center,extent){
 camera.getWorldDirection(forward);
 camera.getWorldPosition(cameraPosition);
 const depth=forward.dot(center)-forward.dot(cameraPosition);
 const half=(Math.abs(forward.x)*extent.x+Math.abs(forward.y)*extent.y+Math.abs(forward.z)*extent.z)/2;
 const pad=Math.max(.2,half*.02);
 const near=Math.max(.05,depth-half-pad),far=Math.max(near+1,depth+half+pad);
 if(Math.abs(camera.near-near)<.002&&Math.abs(camera.far-far)<.002)return;
 camera.near=near;camera.far=far;camera.updateProjectionMatrix();
}
