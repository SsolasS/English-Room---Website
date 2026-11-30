import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { gsap } from 'gsap';

type Config = {
  heading: string; supporting: string; introduction: string; cta: string;
  timing: { delay: number; stagger: number }; position: { x: string; y: string };
};

export default function BoothScene({ config }: { config: Config }) {
  const host = useRef<HTMLDivElement>(null);
  const toggleDoor = useRef<(() => void) | null>(null);
  const replay = useRef<(() => void) | null>(null);
  const [fallback, setFallback] = useState(false);
  const [doorIsOpen, setDoorIsOpen] = useState(false);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const probe = document.createElement('canvas');
    if (!probe.getContext('webgl2') && !probe.getContext('webgl')) {
      setFallback(true);
      return;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: window.devicePixelRatio < 2,
        powerPreference: 'low-power',
      });
    } catch {
      setFallback(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(element.clientWidth, element.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setClearColor(0x000000, 0);
    element.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, element.clientWidth / element.clientHeight, 0.1, 100);
    scene.add(new THREE.HemisphereLight(0xffffff, 0xeeeeea, 2.1));
    const key = new THREE.DirectionalLight(0xffffff, 3);
    key.position.set(-4, 8, 5);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xf7e8db, 1.2);
    fill.position.set(5, 3, -4);
    scene.add(fill);
    const boothRoot = new THREE.Group();
    scene.add(boothRoot);

    let disposed = false;
    let frame = 0;
    let isVisible = true;
    let door: THREE.Group | undefined;
    const closedAngle = Math.PI;
    const openingAngle = Math.PI + THREE.MathUtils.degToRad(120);
    let doorOpen = false;
    let loveSign: THREE.Group | undefined;
    let signHover: gsap.core.Tween | undefined;
    const baseYaw = THREE.MathUtils.degToRad(-20);
    let pointerYaw = baseYaw;
    const mouseYawRange = THREE.MathUtils.degToRad(18);
    let activeTimeline: gsap.core.Timeline | undefined;
    let visibilityObserver: IntersectionObserver | undefined;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const render = () => {
      if (disposed || !isVisible) return;
      if (!doorOpen && !activeTimeline?.isActive()) {
        boothRoot.rotation.y = THREE.MathUtils.damp(boothRoot.rotation.y, pointerYaw, 5, 1 / 60);
      }
      renderer.render(scene, camera);
      frame = requestAnimationFrame(render);
    };
    const onMouseMove = (event: MouseEvent) => {
      if (doorOpen) return;
      const cursorX = THREE.MathUtils.clamp((event.clientX / window.innerWidth) * 2 - 1, -1, 1);
      pointerYaw = baseYaw + cursorX * mouseYawRange;
    };
    const resetMouseTarget = () => { pointerYaw = baseYaw; };
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('blur', resetMouseTarget);
    const resize = () => {
      if (!element.clientWidth || !element.clientHeight) return;
      camera.aspect = element.clientWidth / element.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(element.clientWidth, element.clientHeight);
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(element);
    visibilityObserver = new IntersectionObserver(entries => {
      isVisible = entries[0]?.isIntersecting ?? true;
      if (isVisible) {
        cancelAnimationFrame(frame);
        render();
      } else {
        cancelAnimationFrame(frame);
      }
    });
    visibilityObserver.observe(element);

    const draco = new DRACOLoader();
    draco.setDecoderPath('/draco/');
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    loader.load('/models/telephone-booth.glb', gltf => {
      if (disposed) return;
      const model = gltf.scene;
      // The source has no animation clips. Its original Cylinder group is the complete
      // hinged door assembly; its group origin sits on the hinge and it starts modeled open.
      door = model.getObjectByName('Cylinder') as THREE.Group | undefined;
      const openBounds = new THREE.Box3().setFromObject(model);
      if (door) door.rotation.y = closedAngle;
      const bounds = openBounds.union(new THREE.Box3().setFromObject(model));
      const center = bounds.getCenter(new THREE.Vector3());
      model.position.sub(center);
      boothRoot.add(model);
      const size = bounds.getSize(new THREE.Vector3());
      const signCanvas = document.createElement('canvas');
      signCanvas.width = 1024;
      signCanvas.height = 256;
      const ctx = signCanvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#fffaf6';
        ctx.beginPath();
        ctx.roundRect(12, 12, 1000, 232, 40);
        ctx.fill();
        ctx.font = '700 126px Arial, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#292625';
        ctx.fillText('I', 235, 132);
        ctx.fillStyle = '#bd202b';
        ctx.font = '120px Arial, sans-serif';
        ctx.fillText('♥', 405, 134);
        ctx.fillStyle = '#292625';
        ctx.font = '700 108px Arial, sans-serif';
        ctx.fillText('English', 690, 132);
      }
      const signTexture = new THREE.CanvasTexture(signCanvas);
      signTexture.colorSpace = THREE.SRGBColorSpace;
      const signMaterial = new THREE.MeshBasicMaterial({ map: signTexture, transparent: true, side: THREE.DoubleSide });
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(size.x * 0.92, size.x * 0.23), signMaterial);
      loveSign = new THREE.Group();
      loveSign.add(sign);
      loveSign.position.set(size.x * 0.25, -size.y * 0.03, size.z * 0.28);
      loveSign.rotation.y = -0.12;
      loveSign.scale.setScalar(0.001);
      boothRoot.add(loveSign);
      camera.position.set(size.x * 1.35, size.y * 0.66, size.z * 3.5);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();

      const openDoor = () => {
        if (!door) return;
        doorOpen = true;
        setDoorIsOpen(true);
        gsap.to(door.rotation, { y: openingAngle, duration: reducedMotion ? 0.01 : 0.95, ease: 'power2.inOut', overwrite: true });
        if (loveSign) {
          gsap.killTweensOf(loveSign.position);
          gsap.to(loveSign.scale, { x: 1, y: 1, z: 1, duration: reducedMotion ? 0.01 : 0.38, ease: 'back.out(2.2)', delay: reducedMotion ? 0 : 0.48, overwrite: true });
          gsap.to(loveSign.position, { x: size.x * 0.88, y: size.y * 0.03, duration: reducedMotion ? 0.01 : 0.68, ease: 'power3.out', delay: reducedMotion ? 0 : 0.48, overwrite: true });
          signHover?.kill();
          signHover = gsap.to(loveSign.position, { y: size.y * 0.075, duration: 1.15, ease: 'sine.inOut', repeat: -1, yoyo: true, delay: reducedMotion ? 0 : 1.1 });
        }
      };
      const closeDoor = () => {
        if (!door) return;
        doorOpen = false;
        setDoorIsOpen(false);
        signHover?.kill();
        if (loveSign) {
          gsap.killTweensOf([loveSign.position, loveSign.scale]);
          gsap.to(loveSign.position, { x: size.x * 0.25, y: -size.y * 0.03, duration: reducedMotion ? 0.01 : 0.38, ease: 'power2.in', overwrite: true });
          gsap.to(loveSign.scale, { x: 0.001, y: 0.001, z: 0.001, duration: reducedMotion ? 0.01 : 0.3, ease: 'power2.in', delay: reducedMotion ? 0 : 0.12, overwrite: true });
        }
        gsap.to(door.rotation, { y: closedAngle, duration: reducedMotion ? 0.01 : 0.82, ease: 'power2.inOut', overwrite: true });
      };
      const playEntrance = () => {
        activeTimeline?.kill();
        signHover?.kill();
        gsap.killTweensOf(boothRoot);
        if (loveSign) {
          gsap.killTweensOf([loveSign.position, loveSign.scale]);
          loveSign.position.set(size.x * 0.25, -size.y * 0.03, size.z * 0.28);
          loveSign.scale.setScalar(0.001);
        }
        if (door) {
          gsap.killTweensOf(door.rotation);
          door.rotation.y = closedAngle;
        }
        doorOpen = false;
        setDoorIsOpen(false);
        boothRoot.scale.setScalar(reducedMotion ? 1 : 0.001);
        boothRoot.rotation.y = reducedMotion ? baseYaw : -0.48;
        activeTimeline = gsap.timeline();
        if (!reducedMotion) {
          activeTimeline.to(boothRoot.scale, { x: 1, y: 1, z: 1, duration: 1.1, ease: 'power3.out' }, 0);
          activeTimeline.to(boothRoot.rotation, { y: baseYaw, duration: 1.65, ease: 'power2.inOut' }, 0);
          activeTimeline.to(camera.position, { x: size.x * 0.38, y: size.y * 0.62, z: size.z * 3.1, duration: 1.5, ease: 'power2.inOut', onUpdate: () => camera.lookAt(0, 0, 0) }, 0.1);
          activeTimeline.call(() => {
            if (!disposed) openDoor();
          }, undefined, 1.2);
        } else {
          openDoor();
        }
      };
      toggleDoor.current = () => {
        if (activeTimeline?.isActive()) {
          activeTimeline.kill();
          if (door) gsap.killTweensOf(door.rotation);
        }
        doorOpen ? closeDoor() : openDoor();
      };
      replay.current = playEntrance;
      playEntrance();
      render();
    }, undefined, error => {
      console.error('Telephone booth GLB failed to load.', error);
      if (!disposed) setFallback(true);
    });

    return () => {
      disposed = true;
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('blur', resetMouseTarget);
      cancelAnimationFrame(frame);
      activeTimeline?.kill();
      signHover?.kill();
      resizeObserver.disconnect();
      visibilityObserver?.disconnect();
      draco.dispose();
      scene.traverse(object => {
        if (!(object as THREE.Mesh).isMesh) return;
        const mesh = object as THREE.Mesh;
        mesh.geometry.dispose();
        if (Array.isArray(mesh.material)) mesh.material.forEach(material => material.dispose());
        else mesh.material.dispose();
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [config]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggleDoor.current?.();
    } else if (event.key.toLowerCase() === 'r') {
      replay.current?.();
    }
  };
  return <div className="booth-stage">
    <div
      ref={host}
      className="booth-canvas"
      role="button"
      tabIndex={0}
      aria-label={`Telephone booth door ${doorIsOpen ? 'open' : 'closed'}. Click or press Enter to toggle; press R to replay.`}
      onClick={() => toggleDoor.current?.()}
      onDoubleClick={() => replay.current?.()}
      onKeyDown={onKeyDown}
    />
    {fallback && <div className="fallback-booth" aria-hidden="true"><div className="fallback-roof">TELEPHONE</div><div className="fallback-body"><span/><span/><span/><i/></div></div>}
  </div>;
}
