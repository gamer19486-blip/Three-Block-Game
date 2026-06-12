import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

const BLOCK_HEIGHT = 2;
const INITIAL_BLOCK_SIZE = 10;
const INITIAL_SPEED = 0.12;
const SPEED_INCREMENT = 0.025;
const SPEED_INCREASE_EVERY = 8;
const PERFECT_EPSILON = 0.05;
const MAX_COMEBACK_SIZE = 10;
const STREAK_FOR_COMEBACK = 3;
const CAMERA_OFFSET_Y = 18;
const CAMERA_OFFSET_Z = 22;

function lerp(a: number, b: number, t: number) {
    return a + (b - a) * t;
}

class StackGame {
    container: HTMLElement;
    onScoreUpdate: (score: number) => void;
    onGameOver: (score: number, highScore: number) => void;
    onGameRestart: () => void;

    renderer!: THREE.WebGLRenderer;
    scene!: THREE.Scene;
    camera!: THREE.OrthographicCamera;
    ambientLight!: THREE.AmbientLight;
    dirLight!: THREE.DirectionalLight;
    
    blocks: any[] = [];
    cutPieces: any[] = [];
    activeBlock: any = null;
    lastBlock: any = null;
    
    direction = 1;
    moveAxis = 'x';
    blockSpeed = INITIAL_SPEED;
    score = 0;
    highScore = 0;
    gameState = 0; // 0: playing, 1: gameover
    perfectStreak = 0;
    flashMesh: THREE.Line | null = null;
    flashTimer = 0;
    backgroundColor = new THREE.Color();
    baseHue = 170;
    topHue = 320;
    
    animationFrameId: number = 0;
    lastTime = 0;
    
    constructor(
        container: HTMLElement,
        onScoreUpdate: (score: number) => void,
        onGameOver: (score: number, highScore: number) => void,
        onGameRestart: () => void
    ) {
        this.container = container;
        this.onScoreUpdate = onScoreUpdate;
        this.onGameOver = onGameOver;
        this.onGameRestart = onGameRestart;
        
        this.init();
        this.resetGame();
        this.animate = this.animate.bind(this);
        this.animationFrameId = requestAnimationFrame(this.animate);
    }
    
    init() {
        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
        this.renderer.setPixelRatio(window.devicePixelRatio);
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.shadowMap.enabled = false;
        
        while (this.container.firstChild) {
            this.container.removeChild(this.container.firstChild);
        }
        this.container.appendChild(this.renderer.domElement);

        this.scene = new THREE.Scene();
        this.renderer.setClearColor(this.getGradientColor(0));

        this.camera = new THREE.OrthographicCamera(
            window.innerWidth / -32,
            window.innerWidth / 32,
            window.innerHeight / 32,
            window.innerHeight / -32,
            0.1,
            1000
        );
        this.camera.position.set(18, CAMERA_OFFSET_Y, CAMERA_OFFSET_Z);
        this.camera.lookAt(0, 0, 0);

        this.ambientLight = new THREE.AmbientLight(0xffffff, 0.66);
        this.scene.add(this.ambientLight);

        this.dirLight = new THREE.DirectionalLight(0xffffff, 0.72);
        this.dirLight.position.set(8, 40, 16);
        this.scene.add(this.dirLight);

        const bgPlane = new THREE.Mesh(
            new THREE.PlaneGeometry(200, 200),
            new THREE.MeshBasicMaterial({ color: 0x89d6c2, depthWrite: false })
        );
        bgPlane.position.y = -32;
        bgPlane.position.z = -60;
        this.scene.add(bgPlane);

        this.onWindowResize = this.onWindowResize.bind(this);
        window.addEventListener('resize', this.onWindowResize);
        
        this.onUserInput = this.onUserInput.bind(this);
        this.renderer.domElement.addEventListener('pointerdown', this.onUserInput);
        this.renderer.domElement.addEventListener('touchstart', this.onUserInput, { passive: false });
    }

    onUserInput(e: Event) {
        if (e.type === 'touchstart') {
            e.preventDefault();
        }
        if (this.gameState === 0) {
            this.dropActiveBlock();
        } else if (this.gameState === 1) {
            this.resetGame();
        }
    }

    getGradientColor(t: number) {
        const h = lerp(this.baseHue, this.topHue, t);
        this.backgroundColor.setHSL(h / 360, 0.55, 0.65);
        return this.backgroundColor.getStyle();
    }

    createBlock(width: number, depth: number, y: number, color: number, x = 0, z = 0) {
        const geometry = new THREE.BoxGeometry(width, BLOCK_HEIGHT, depth);
        const material = new THREE.MeshLambertMaterial({ color: color });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.set(x, y, z);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
    }

    createFlashOutline(width: number, depth: number, y: number) {
        const shape = new THREE.Shape();
        shape.moveTo(-width / 2, -depth / 2);
        shape.lineTo(width / 2, -depth / 2);
        shape.lineTo(width / 2, depth / 2);
        shape.lineTo(-width / 2, depth / 2);
        shape.lineTo(-width / 2, -depth / 2);
        const geometry = new THREE.BufferGeometry().setFromPoints(shape.getPoints());
        const material = new THREE.LineBasicMaterial({ color: 0xffffff, linewidth: 2, transparent: true, opacity: 1 });
        const line = new THREE.Line(geometry, material);
        line.position.y = y + BLOCK_HEIGHT / 2 + 0.07;
        line.renderOrder = 2;
        return line;
    }

    getBlockColor(idx: number, total: number) {
        const t = total <= 1 ? 0 : idx / (total - 1);
        const h = lerp(this.baseHue, this.topHue, t);
        const c = new THREE.Color();
        c.setHSL(h / 360, 0.13 + t * 0.13, 1 - t * 0.25);
        return c.getHex();
    }

    resetGame() {
        while (this.blocks.length) {
            const b = this.blocks.pop();
            this.scene.remove(b.mesh);
            b.mesh.geometry.dispose();
            (b.mesh.material as THREE.Material).dispose();
        }
        while (this.cutPieces.length) {
            const c = this.cutPieces.pop();
            this.scene.remove(c.mesh);
            c.mesh.geometry.dispose();
            (c.mesh.material as THREE.Material).dispose();
        }
        if (this.activeBlock) {
            this.scene.remove(this.activeBlock.mesh);
            this.activeBlock.mesh.geometry.dispose();
            (this.activeBlock.mesh.material as THREE.Material).dispose();
            this.activeBlock = null;
        }
        if (this.flashMesh) {
            this.scene.remove(this.flashMesh);
            this.flashMesh.geometry.dispose();
            (this.flashMesh.material as THREE.Material).dispose();
            this.flashMesh = null;
        }
        this.score = 0;
        this.blockSpeed = INITIAL_SPEED;
        this.perfectStreak = 0;
        this.direction = 1;
        this.moveAxis = 'x';
        this.backgroundColor.setStyle(this.getGradientColor(0));
        this.renderer.setClearColor(this.backgroundColor);
        this.setupTower();
        this.spawnNextBlock();
        this.onScoreUpdate(this.score);
        this.gameState = 0;
        if (this.onGameRestart) {
            this.onGameRestart();
        }
    }

    setupTower() {
        const color = this.getBlockColor(0, 16);
        const mesh = this.createBlock(INITIAL_BLOCK_SIZE, INITIAL_BLOCK_SIZE, BLOCK_HEIGHT / 2, color);
        this.scene.add(mesh);
        this.blocks.push({
            mesh: mesh,
            width: INITIAL_BLOCK_SIZE,
            depth: INITIAL_BLOCK_SIZE,
            x: 0,
            z: 0,
            y: BLOCK_HEIGHT / 2
        });
        this.lastBlock = this.blocks[this.blocks.length - 1];
    }

    spawnNextBlock = () => {
        const prev = this.blocks[this.blocks.length - 1];
        let width = prev.width;
        let depth = prev.depth;
        let x = prev.x, z = prev.z;
        let color = this.getBlockColor(this.blocks.length, 16);
        let y = prev.y + BLOCK_HEIGHT;
        if (this.moveAxis === 'x') {
            x = -18 * this.direction;
        } else {
            z = -18 * this.direction;
        }
        const mesh = this.createBlock(width, depth, y, color, x, z);
        this.scene.add(mesh);
        this.activeBlock = {
            mesh: mesh,
            width: width,
            depth: depth,
            x: x,
            z: z,
            y: y,
            direction: this.direction,
            moveAxis: this.moveAxis,
            speed: this.blockSpeed,
            state: 'sliding'
        };
    }

    dropActiveBlock() {
        if (!this.activeBlock || this.activeBlock.state !== 'sliding') return;
        this.activeBlock.state = 'dropping';
        const prev = this.blocks[this.blocks.length - 1];
        let overlap, cutLeft = 0, cutRight = 0, cutFront = 0, cutBack = 0;
        let axis = this.activeBlock.moveAxis;
        let perfect = false;
        let offset = 0;
        if (axis === 'x') {
            offset = this.activeBlock.x - prev.x;
            overlap = this.activeBlock.width - Math.abs(offset);
            if (Math.abs(offset) < PERFECT_EPSILON) {
                perfect = true;
                overlap = this.activeBlock.width;
            }
            if (overlap <= 0) {
                this.missBlock();
                return;
            }
            cutLeft = offset > 0 ? offset : 0;
            cutRight = offset < 0 ? -offset : 0;
        } else {
            offset = this.activeBlock.z - prev.z;
            overlap = this.activeBlock.depth - Math.abs(offset);
            if (Math.abs(offset) < PERFECT_EPSILON) {
                perfect = true;
                overlap = this.activeBlock.depth;
            }
            if (overlap <= 0) {
                this.missBlock();
                return;
            }
            cutFront = offset > 0 ? offset : 0;
            cutBack = offset < 0 ? -offset : 0;
        }
        if (perfect) {
            this.perfectStreak++;
            this.flashTimer = 0.3;
            if (this.flashMesh) {
                this.scene.remove(this.flashMesh);
                this.flashMesh.geometry.dispose();
                (this.flashMesh.material as THREE.Material).dispose();
                this.flashMesh = null;
            }
            this.flashMesh = this.createFlashOutline(this.activeBlock.width, this.activeBlock.depth, this.activeBlock.y);
            this.scene.add(this.flashMesh);
            if (this.perfectStreak >= STREAK_FOR_COMEBACK) {
                if (axis === 'x') {
                    this.activeBlock.width = Math.min(MAX_COMEBACK_SIZE, INITIAL_BLOCK_SIZE);
                } else {
                    this.activeBlock.depth = Math.min(MAX_COMEBACK_SIZE, INITIAL_BLOCK_SIZE);
                }
                this.perfectStreak = 0;
            }
        } else {
            this.perfectStreak = 0;
            if (axis === 'x') {
                if (cutLeft > 0) this.createCutPiece('x', this.activeBlock, cutLeft, 1);
                if (cutRight > 0) this.createCutPiece('x', this.activeBlock, cutRight, -1);
                this.activeBlock.width = overlap;
                this.activeBlock.x = prev.x + offset / 2;
            } else {
                if (cutFront > 0) this.createCutPiece('z', this.activeBlock, cutFront, 1);
                if (cutBack > 0) this.createCutPiece('z', this.activeBlock, cutBack, -1);
                this.activeBlock.depth = overlap;
                this.activeBlock.z = prev.z + offset / 2;
            }
        }
        this.activeBlock.mesh.scale.set(
            this.activeBlock.width / this.activeBlock.mesh.geometry.parameters.width,
            1,
            this.activeBlock.depth / this.activeBlock.mesh.geometry.parameters.depth
        );
        this.activeBlock.mesh.position.set(this.activeBlock.x, this.activeBlock.y, this.activeBlock.z);
        this.blocks.push({
            mesh: this.activeBlock.mesh,
            width: this.activeBlock.width,
            depth: this.activeBlock.depth,
            x: this.activeBlock.x,
            z: this.activeBlock.z,
            y: this.activeBlock.y
        });
        this.lastBlock = this.activeBlock;
        this.activeBlock = null;
        this.score++;
        this.onScoreUpdate(this.score);
        if (this.score % SPEED_INCREASE_EVERY === 0) this.blockSpeed += SPEED_INCREMENT;
        this.direction *= -1;
        this.moveAxis = this.moveAxis === 'x' ? 'z' : 'x';
        setTimeout(this.spawnNextBlock, 130);
    }

    missBlock() {
        this.activeBlock.state = 'falling';
        this.activeBlock.fallVelocity = -0.7;
        this.activeBlock.fallTimer = 0;
        if (this.score > this.highScore) {
            this.highScore = this.score;
        }
        this.gameState = 1;
        this.onGameOver(this.score, this.highScore);
    }

    createCutPiece(axis: string, block: any, cutSize: number, dir: number) {
        let width = block.width, depth = block.depth, x = block.x, z = block.z;
        if (axis === 'x') {
            width = cutSize;
            x += dir * (block.width / 2 + cutSize / 2) - dir * (cutSize / 2);
        } else {
            depth = cutSize;
            z += dir * (block.depth / 2 + cutSize / 2) - dir * (cutSize / 2);
        }
        const mesh = this.createBlock(width, depth, block.y, 0xdedede, x, z);
        this.scene.add(mesh);
        this.cutPieces.push({
            mesh: mesh,
            velocity: new THREE.Vector3(
                axis === 'x' ? 0.17 * dir : 0,
                -0.38,
                axis === 'z' ? 0.17 * dir : 0
            )
        });
    }

    updateCutPieces(dt: number) {
        for (let i = this.cutPieces.length - 1; i >= 0; i--) {
            const c = this.cutPieces[i];
            c.mesh.position.addScaledVector(c.velocity, dt * 60);
            c.velocity.y -= 0.022 * dt * 60;
            if (c.mesh.position.y < -40) {
                this.scene.remove(c.mesh);
                c.mesh.geometry.dispose();
                (c.mesh.material as THREE.Material).dispose();
                this.cutPieces.splice(i, 1);
            }
        }
    }

    updateFlash(dt: number) {
        if (this.flashMesh) {
            this.flashTimer -= dt;
            if (this.flashTimer <= 0) {
                this.scene.remove(this.flashMesh);
                this.flashMesh.geometry.dispose();
                (this.flashMesh.material as THREE.Material).dispose();
                this.flashMesh = null;
            } else {
                (this.flashMesh.material as THREE.LineBasicMaterial).opacity = Math.max(0, this.flashTimer / 0.3);
            }
        }
    }

    animate(time: number) {
        this.animationFrameId = requestAnimationFrame(this.animate);
        if (!this.lastTime) this.lastTime = time;
        const dt = Math.min(0.035, (time - this.lastTime) / 1000);
        this.lastTime = time;

        if (this.activeBlock && this.activeBlock.state === 'sliding') {
            let bound = 18;
            if (this.activeBlock.moveAxis === 'x') {
                this.activeBlock.x += this.activeBlock.speed * this.activeBlock.direction;
                if (this.activeBlock.x > bound) {
                    this.activeBlock.x = bound;
                    this.activeBlock.direction *= -1;
                }
                if (this.activeBlock.x < -bound) {
                    this.activeBlock.x = -bound;
                    this.activeBlock.direction *= -1;
                }
                this.activeBlock.mesh.position.x = this.activeBlock.x;
            } else {
                this.activeBlock.z += this.activeBlock.speed * this.activeBlock.direction;
                if (this.activeBlock.z > bound) {
                    this.activeBlock.z = bound;
                    this.activeBlock.direction *= -1;
                }
                if (this.activeBlock.z < -bound) {
                    this.activeBlock.z = -bound;
                    this.activeBlock.direction *= -1;
                }
                this.activeBlock.mesh.position.z = this.activeBlock.z;
            }
        }
        if (this.activeBlock && this.activeBlock.state === 'falling') {
            this.activeBlock.mesh.position.y += this.activeBlock.fallVelocity;
            this.activeBlock.fallVelocity -= 0.04;
            if (this.activeBlock.mesh.position.y < -40) {
                this.activeBlock.mesh.position.y = -40;
            }
        }
        this.updateCutPieces(dt);
        this.updateFlash(dt);
        if (this.blocks.length > 0) {
            const topY = this.blocks[this.blocks.length - 1].y;
            this.camera.position.y = lerp(this.camera.position.y, topY + CAMERA_OFFSET_Y, 0.08);
            this.camera.position.z = lerp(this.camera.position.z, CAMERA_OFFSET_Z + Math.max(0, (this.blocks.length - 12) * 0.5), 0.08);
        }
        if (this.score > 0) {
            let t = Math.min(1, this.score / 30);
            const col = this.getGradientColor(t);
            this.renderer.setClearColor(col);
        }
        this.renderer.render(this.scene, this.camera);
    }

    onWindowResize() {
        this.camera.left = window.innerWidth / -32;
        this.camera.right = window.innerWidth / 32;
        this.camera.top = window.innerHeight / 32;
        this.camera.bottom = window.innerHeight / -32;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
    }

    destroy() {
        cancelAnimationFrame(this.animationFrameId);
        window.removeEventListener('resize', this.onWindowResize);
        if (this.container && this.container.contains(this.renderer.domElement)) {
            this.renderer.domElement.removeEventListener('pointerdown', this.onUserInput);
            this.renderer.domElement.removeEventListener('touchstart', this.onUserInput);
            this.container.removeChild(this.renderer.domElement);
        }
        this.renderer.dispose();
    }
}

export default function App() {
    const mountRef = useRef<HTMLDivElement>(null);
    const [score, setScore] = useState(0);
    const [gameState, setGameState] = useState<0 | 1>(0);
    const [highScore, setHighScore] = useState(0);

    useEffect(() => {
        if (!mountRef.current) return;
        
        const game = new StackGame(
            mountRef.current,
            (s) => setScore(s),
            (_s, hs) => {
                setGameState(1);
                setHighScore(hs);
            },
            () => setGameState(0)
        );

        return () => {
            game.destroy();
        };
    }, []);

    useEffect(() => {
        const preventDefault = (e: Event) => e.preventDefault();
        document.addEventListener('contextmenu', preventDefault);
        return () => document.removeEventListener('contextmenu', preventDefault);
    }, []);

    return (
        <div className="relative w-full h-screen overflow-hidden bg-gray-900 select-none touch-none">
            <div ref={mountRef} className="absolute inset-0 z-0 touch-none" />
            
            <div className="absolute top-8 w-full text-center pointer-events-none z-10">
                <h1 className="text-5xl font-bold text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.6)] font-sans">
                    {score}
                </h1>
            </div>

            {gameState === 1 && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-20">
                    <div className="text-center p-8 bg-black/40 backdrop-blur-sm rounded-2xl drop-shadow-xl">
                        <h2 className="text-4xl font-bold text-white mb-2">Game Over!</h2>
                        <p className="text-2xl text-white/90 mb-1">Score: {score}</p>
                        <p className="text-xl text-white/70 mb-6">High Score: {highScore}</p>
                        <p className="text-xl text-white animate-pulse">Tap to Restart</p>
                    </div>
                </div>
            )}
        </div>
    );
}
