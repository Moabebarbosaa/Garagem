// Guitar Villain — o que o jogo usa do Three.js, empacotado num arquivo só (public/vendor/three-<versão>.min.js).
// O projeto não tem empacotador; este arquivo existe só para gerar o pacote. Para atualizar o Three.js:
//   npm i --no-save three@<versão> esbuild
//   npx esbuild tools/three-vendor.js --bundle --format=esm --minify --legal-comments=inline --outfile=public/vendor/three-<versão>.min.js
// e troque o nome do arquivo no import de public/js/stage3d.js. Se o stage3d.js passar a usar outra peça do Three.js
// (T.Alguma), acrescente-a na lista abaixo.
export {
  AdditiveBlending, AmbientLight, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, ConeGeometry,
  CylinderGeometry, DirectionalLight, DoubleSide, DynamicDrawUsage, Float32BufferAttribute, Group, HalfFloatType,
  HemisphereLight, InstancedBufferAttribute, InstancedMesh, LatheGeometry, Matrix4, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, NeutralToneMapping, PMREMGenerator, PerspectiveCamera, PlaneGeometry, PointLight, Points,
  RingGeometry, SRGBColorSpace, Scene, ShaderMaterial, SphereGeometry, Sprite, SpriteMaterial, TorusGeometry,
  Vector2, Vector3, Vector4, WebGLRenderTarget, WebGLRenderer,
} from 'three';
export { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
export { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
export { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
export { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
export { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
