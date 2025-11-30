// --- CONFIGURATION ---
const firebaseConfig = {
    // !!! REPLACE THESE WITH YOUR FIREBASE CONFIG VALUES !!!
    apiKey: "YOUR_API_KEY",
    authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
    databaseURL: "https://YOUR_PROJECT_ID-default-rtdb.firebaseio.com",
    projectId: "YOUR_PROJECT_ID",
    storageBucket: "YOUR_PROJECT_ID.appspot.com",
    messagingSenderId: "SENDER_ID",
    appId: "APP_ID"
};

// --- INITIALIZATION ---
firebase.initializeApp(firebaseConfig);
const db = firebase.database();
const auth = firebase.auth();

// --- STATE ---
const state = {
    user: null, // { uid, name, avatar }
    room: null, // roomId
    isHost: false,
    players: {},
    gameListeners: [] // to detach later
};

// --- APP CONTROLLER ---
const app = {
    init: () => {
        app.randomizeAvatar();
        // Check session
        auth.onAuthStateChanged(u => {
            if(u && state.user) { // already logged in logic handled in auth()
            }
        });
    },

    randomizeAvatar: () => {
        const seed = Math.random().toString(36).substring(7);
        const url = `https://api.dicebear.com/7.x/bottts/svg?seed=${seed}`;
        document.getElementById('login-avatar').src = url;
        document.getElementById('login-avatar').dataset.url = url;
    },

    auth: () => {
        const name = document.getElementById('inp-username').value || "Player" + Math.floor(Math.random()*1000);
        const avatar = document.getElementById('login-avatar').dataset.url;
        
        auth.signInAnonymously().then(res => {
            state.user = { uid: res.user.uid, name, avatar };
            // Update User DB
            db.ref(`users/${state.user.uid}`).update({
                name, avatar, lastSeen: Date.now()
            });
            // Setup DB entry if new
            db.ref(`users/${state.user.uid}/wins`).transaction(w => w || 0);
            
            // UI Update
            document.getElementById('lobby-name').innerText = name;
            document.getElementById('lobby-avatar').src = avatar;
            app.switchView('view-lobby');
            app.loadLeaderboard();
        });
    },

    switchView: (id) => {
        document.querySelectorAll('section').forEach(s => s.classList.remove('active', 'hidden'));
        document.querySelectorAll('section').forEach(s => s.classList.add('hidden'));
        document.getElementById(id).classList.remove('hidden');
        setTimeout(() => document.getElementById(id).classList.add('active'), 10);
    },

    // --- LOBBY ---
    loadLeaderboard: () => {
        db.ref('users').orderByChild('wins').limitToLast(10).on('value', snap => {
            const list = document.getElementById('leaderboard-list');
            list.innerHTML = '';
            const arr = [];
            snap.forEach(c => arr.push(c.val()));
            arr.reverse().forEach(u => {
                list.innerHTML += `<li><img src="${u.avatar}" class="mini-avatar"> ${u.name} <span style="margin-left:auto">${u.wins || 0} Wins</span></li>`;
            });
        });
    },

    createRoom: () => {
        const code = Math.random().toString(36).substring(2, 7).toUpperCase();
        const roomRef = db.ref(`rooms/${code}`);
        roomRef.set({
            host: state.user.uid,
            status: 'waiting',
            players: {
                [state.user.uid]: { name: state.user.name, avatar: state.user.avatar, score: 0 }
            }
        }).then(() => app.enterRoom(code, true));
    },

    joinRoom: () => {
        const code = document.getElementById('inp-room-code').value.toUpperCase();
        if(!code) return alert("Enter code");
        db.ref(`rooms/${code}`).once('value', s => {
            if(!s.exists()) return alert("Room not found");
            if(s.val().status === 'playing') return alert("Game in progress");
            
            db.ref(`rooms/${code}/players/${state.user.uid}`).set({
                name: state.user.name, avatar: state.user.avatar, score: 0
            }).then(() => app.enterRoom(code, false));
        });
    },

    // --- ROOM LOGIC ---
    enterRoom: (code, isHost) => {
        state.room = code;
        state.isHost = isHost;
        document.getElementById('room-display-code').innerText = `CODE: ${code}`;
        app.switchView('view-room');
        
        // Listeners
        const rRef = db.ref(`rooms/${code}`);
        
        // Players
        rRef.child('players').on('value', s => {
            state.players = s.val() || {};
            const ul = document.getElementById('room-players');
            ul.innerHTML = '';
            Object.entries(state.players).forEach(([k, v]) => {
                ul.innerHTML += `<li><img src="${v.avatar}" class="mini-avatar"> ${v.name} [${v.score}] ${k === s.val().host ? '<span class="host-badge">HOST</span>' : ''}</li>`;
            });
            // Update Host Status dynamically (if host leaves)
            if(!state.players[state.user.uid]) app.leaveRoom(); 
        });

        // Chat
        rRef.child('chat').limitToLast(20).on('child_added', s => {
            const m = s.val();
            const box = document.getElementById('chat-box');
            box.innerHTML += `<div class="chat-msg"><span class="chat-name">${m.name}:</span> ${m.text}</div>`;
            box.scrollTop = box.scrollHeight;
        });

        // Game State Sync
        rRef.on('value', s => {
            const data = s.val();
            if(!data) return; // Room deleted
            
            // Host transfer logic if simple
            if(data.host === state.user.uid) state.isHost = true;

            const selector = document.getElementById('game-selector');
            const stage = document.getElementById('game-stage');
            const hostControls = document.getElementById('host-controls');

            if (data.status === 'waiting') {
                stage.classList.add('hidden');
                if (state.isHost) selector.classList.remove('hidden');
                else selector.classList.add('hidden');
            } else if (data.status === 'playing') {
                selector.classList.add('hidden');
                stage.classList.remove('hidden');
                document.getElementById('game-title').innerText = data.gameType.toUpperCase();
                if(state.isHost) hostControls.classList.remove('hidden');
                
                // ROUTER
                game.render(data.gameType, data.gameState);
            }
        });
    },

    leaveRoom: () => {
        if(!state.room) return;
        db.ref(`rooms/${state.room}/players/${state.user.uid}`).remove();
        db.ref(`rooms/${state.room}`).off(); // Remove listeners
        state.room = null;
        state.isHost = false;
        app.switchView('view-lobby');
    },

    sendChat: () => {
        const txt = document.getElementById('inp-chat').value;
        if(!txt || !state.room) return;
        db.ref(`rooms/${state.room}/chat`).push({
            name: state.user.name, text: txt, time: Date.now()
        });
        document.getElementById('inp-chat').value = '';
    }
};

// --- GAME ENGINE ---
const game = {
    start: (type) => {
        if(!state.isHost) return;
        const initial = game.getInitialState(type);
        db.ref(`rooms/${state.room}`).update({
            status: 'playing',
            gameType: type,
            gameState: initial
        });
    },

    reset: () => {
        db.ref(`rooms/${state.room}`).update({ status: 'waiting', gameState: null });
    },

    updateState: (updates) => {
        db.ref(`rooms/${state.room}/gameState`).update(updates);
    },

    announceWinner: (uid) => {
        if(uid && state.players[uid]) {
             db.ref(`users/${uid}/wins`).transaction(w => (w||0) + 1);
             db.ref(`rooms/${state.room}/players/${uid}/score`).transaction(s => (s||0) + 1);
        }
    },

    // --- INITIAL STATES ---
    getInitialState: (type) => {
        const uids = Object.keys(state.players);
        switch(type) {
            case 'tictactoe': return { board: Array(9).fill(null), turn: uids[0], winner: null };
            case 'snake': return { 
                p1: uids[0], p2: uids[1] || null, 
                snake1: [5,5], snake2: [15,15], 
                dir1: 'R', dir2: 'L', 
                food: Math.floor(Math.random()*400), 
                active: true 
            };
            case 'rps': return { phase: 'pick', choices: {}, result: null };
            case 'speed': return { active: false, start: 0, winner: null };
            case 'word': 
                const words = ['APPLE', 'BANANA', 'OFFICE', 'CODE', 'PYTHON', 'MOUSE'];
                return { word: words[Math.floor(Math.random()*words.length)], winner: null };
            case 'memory':
                const icons = ['🐶','🐱','🐭','🐹','🐰','🦊','🐻','🐼'];
                const deck = [...icons, ...icons].sort(() => Math.random()-0.5).map((v,i)=>({id:i, val:v, flipped:false}));
                return { cards: deck, turn: uids[0], pairs: 0 };
            case 'draw': return { drawer: uids[0], word: 'TREE', strokes: [] }; // simplified
            case 'math': 
                const a = Math.floor(Math.random()*20), b = Math.floor(Math.random()*20);
                return { q: `${a} + ${b}`, ans: a+b, winner: null };
            case 'uno':
                const colors = ['R','G','B','Y'];
                const deckU = [];
                colors.forEach(c => { for(let i=0;i<10;i++) deckU.push({c, v:i}); });
                const hands = {}; uids.forEach(u => hands[u] = deckU.splice(0,5));
                return { deck: deckU, hands, top: {c:'R', v:0}, turn: uids[0] };
            case 'tap': return { x: 50, y: 50, scores: {}, end: Date.now() + 30000 };
            default: return {};
        }
    },

    // --- RENDERER ROUTER ---
    render: (type, st) => {
        const cvs = document.getElementById('game-canvas');
        cvs.innerHTML = '';
        
        const renderers = {
            'tictactoe': game.r_ttt,
            'snake': game.r_snake,
            'rps': game.r_rps,
            'speed': game.r_speed,
            'word': game.r_word,
            'memory': game.r_memory,
            'draw': game.r_draw,
            'math': game.r_math,
            'uno': game.r_uno,
            'tap': game.r_tap
        };
        if(renderers[type]) renderers[type](st, cvs);
    },

    // 1. TIC TAC TOE
    r_ttt: (st, el) => {
        const d = document.createElement('div');
        d.className = 'ttt-board';
        st.board.forEach((c, i) => {
            const cell = document.createElement('div');
            cell.className = 'ttt-cell';
            cell.innerText = c || '';
            cell.onclick = () => {
                if(!c && !st.winner && st.turn === state.user.uid) {
                    const sym = Object.keys(state.players).indexOf(state.user.uid) === 0 ? 'X' : 'O';
                    st.board[i] = sym;
                    const next = Object.keys(state.players).find(id => id !== state.user.uid);
                    // Win Logic Simplified
                    const wins = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
                    let w = null;
                    if(wins.some(a => st.board[a[0]] && st.board[a[0]]==st.board[a[1]] && st.board[a[0]]==st.board[a[2]])) w = state.user.uid;
                    
                    if(w) game.announceWinner(w);
                    game.updateState({ board: st.board, turn: next, winner: w });
                }
            };
            d.appendChild(cell);
        });
        el.appendChild(d);
        if(st.winner) el.innerHTML += `<h2>${st.winner === state.user.uid ? "YOU WON!" : "GAME OVER"}</h2>`;
    },

    // 2. SNAKE
    r_snake: (st, el) => {
        const cvs = document.createElement('canvas');
        cvs.id = 'snake-canvas'; cvs.width = 400; cvs.height = 400;
        el.appendChild(cvs);
        const ctx = cvs.getContext('2d');
        const s = 20; // size

        // Render
        ctx.fillStyle = 'red'; ctx.fillRect((st.food%20)*s, Math.floor(st.food/20)*s, s, s);
        
        ctx.fillStyle = 'lime'; 
        st.snake1.forEach(p => ctx.fillRect((p%20)*s, Math.floor(p/20)*s, s, s));
        if(st.snake2) {
            ctx.fillStyle = 'cyan';
            st.snake2.forEach(p => ctx.fillRect((p%20)*s, Math.floor(p/20)*s, s, s));
        }

        // Host Loop
        if(state.isHost && st.active) {
            if(!window.snakeInterval) {
                window.snakeInterval = setInterval(() => {
                    // Move Logic
                    const move = (sn, d) => {
                        let h = sn[0];
                        let x = h%20, y=Math.floor(h/20);
                        if(d=='U') y--; if(d=='D') y++; if(d=='L') x--; if(d=='R') x++;
                        if(x<0||x>19||y<0||y>19) return null; // Crash
                        return y*20+x;
                    };
                    
                    let n1 = move(st.snake1, st.dir1);
                    if(n1 === null || st.snake1.includes(n1)) { game.updateState({active: false}); return; }
                    st.snake1.unshift(n1);
                    if(n1 !== st.food) st.snake1.pop(); else st.food = Math.floor(Math.random()*400);

                    // Simplified P2 Logic (omitted sophisticated crash logic for brevity)
                    if(st.p2) {
                        let n2 = move(st.snake2, st.dir2);
                        if(n2) st.snake2.unshift(n2);
                        if(n2 !== st.food) st.snake2.pop();
                    }
                    game.updateState({snake1: st.snake1, snake2: st.snake2, food: st.food});
                }, 300);
            }
        } else if (!st.active && window.snakeInterval) clearInterval(window.snakeInterval);

        // Controls
        window.onkeydown = e => {
            const k = e.key;
            if(state.user.uid === st.p1) {
                if(k=='ArrowUp') game.updateState({dir1:'U'});
                if(k=='ArrowDown') game.updateState({dir1:'D'});
                if(k=='ArrowLeft') game.updateState({dir1:'L'});
                if(k=='ArrowRight') game.updateState({dir1:'R'});
            }
        };
    },

    // 3. RPS
    r_rps: (st, el) => {
        if(st.phase === 'pick') {
            if(st.choices && st.choices[state.user.uid]) {
                el.innerHTML = "<h3>Waiting for others...</h3>";
            } else {
                const d = document.createElement('div'); d.className = 'rps-btns';
                ['🗿','📄','✂️'].forEach(opt => {
                    const b = document.createElement('button'); b.innerText = opt;
                    b.onclick = () => {
                        const c = {...(st.choices||{}), [state.user.uid]: opt};
                        let ph = 'pick';
                        if(Object.keys(c).length >= Object.keys(state.players).length) ph = 'result';
                        game.updateState({choices: c, phase: ph});
                    };
                    d.appendChild(b);
                });
                el.appendChild(d);
            }
        } else {
            let html = '<div class="rps-result">';
            Object.keys(st.choices).forEach(uid => {
                html += `<p>${state.players[uid].name}: ${st.choices[uid]}</p>`;
            });
            html += '</div>';
            el.innerHTML = html;
        }
    },

    // 4. SPEED CLICK
    r_speed: (st, el) => {
        if(st.winner) return el.innerHTML = `<h1>${state.players[st.winner].name} Won!</h1>`;
        
        if(!st.active) {
            el.innerHTML = "<h3>Wait for it...</h3>";
            if(state.isHost && !st.start) {
                setTimeout(() => {
                    game.updateState({active: true, start: Date.now()});
                }, Math.random() * 3000 + 1000);
                game.updateState({start: 1}); // mark as ticking
            }
        } else {
            const b = document.createElement('button');
            b.className = 'speed-btn'; b.innerText = "CLICK!";
            b.onclick = () => {
                const ms = Date.now() - st.start;
                game.updateState({winner: state.user.uid});
                alert(`Reaction: ${ms}ms`);
                game.announceWinner(state.user.uid);
            };
            el.appendChild(b);
        }
    },

    // 5. WORD GUESS
    r_word: (st, el) => {
        if(st.winner) return el.innerHTML = `<h1>Winner: ${state.players[st.winner].name}</h1><h3>Word was: ${st.word}</h3>`;
        
        // Mask word for guessers
        const display = st.word.split('').map(c => state.isHost ? c : '_').join(' ');
        el.innerHTML = `<div class="word-blanks">${display}</div><p>Guess in Chat!</p>`;

        // Chat listener hook for checking guess
        // (In a real app, this logic belongs in cloud functions, but here client side for SPA)
        if(state.isHost) {
            db.ref(`rooms/${state.room}/chat`).limitToLast(1).on('child_added', s => {
                const m = s.val();
                if(m.text.toUpperCase().trim() === st.word && !st.winner) {
                    // Find user by name (imperfect but functional)
                    const uid = Object.keys(state.players).find(k => state.players[k].name === m.name);
                    game.updateState({winner: uid});
                    game.announceWinner(uid);
                }
            });
        }
    },

    // 6. MEMORY
    r_memory: (st, el) => {
        const grid = document.createElement('div');
        grid.className = 'memory-grid';
        st.cards.forEach((c, i) => {
            const d = document.createElement('div');
            d.className = `mem-card ${c.flipped ? 'flipped' : ''} ${c.solved ? 'solved' : ''}`;
            d.innerText = c.flipped ? c.val : '?';
            d.onclick = () => {
                if(c.flipped || c.solved || st.turn !== state.user.uid) return;
                // Flip Logic
                st.cards[i].flipped = true;
                const flipped = st.cards.filter(x => x.flipped && !x.solved);
                
                if(flipped.length === 2) {
                    if(flipped[0].val === flipped[1].val) {
                        flipped.forEach(x => x.solved = true);
                        game.announceWinner(state.user.uid);
                    } else {
                        // Delay switch turn
                        setTimeout(() => {
                            st.cards.forEach(x => { if(!x.solved) x.flipped = false; });
                            const uids = Object.keys(state.players);
                            const next = uids[(uids.indexOf(st.turn)+1)%uids.length];
                            game.updateState({cards: st.cards, turn: next});
                        }, 1000);
                    }
                }
                game.updateState({cards: st.cards});
            };
            grid.appendChild(d);
        });
        el.appendChild(grid);
        el.innerHTML += `<p>Turn: ${state.players[st.turn].name}</p>`;
    },

    // 7. DRAWING
    r_draw: (st, el) => {
        el.innerHTML = state.user.uid === st.drawer ? `<h3>Draw: ${st.word}</h3>` : `<h3>Guess the drawing!</h3>`;
        const cvs = document.createElement('canvas');
        cvs.id = 'draw-canvas'; cvs.width = 300; cvs.height = 300;
        el.appendChild(cvs);
        const ctx = cvs.getContext('2d');
        
        // Render Strokes
        ctx.lineWidth = 3; ctx.lineCap = 'round';
        (st.strokes || []).forEach(s => {
            ctx.beginPath(); ctx.moveTo(s[0].x, s[0].y);
            s.forEach(p => ctx.lineTo(p.x, p.y));
            ctx.stroke();
        });

        if(state.user.uid === st.drawer) {
            let drawing = false;
            let currentStroke = [];
            cvs.onmousedown = (e) => { drawing = true; currentStroke = [{x:e.offsetX, y:e.offsetY}]; };
            cvs.onmousemove = (e) => {
                if(!drawing) return;
                currentStroke.push({x:e.offsetX, y:e.offsetY});
                ctx.lineTo(e.offsetX, e.offsetY); ctx.stroke();
            };
            cvs.onmouseup = () => {
                drawing = false;
                const newStrokes = [...(st.strokes||[]), currentStroke];
                game.updateState({strokes: newStrokes});
            };
        }
        // Guess logic same as Word Game
    },

    // 8. MATH DUEL
    r_math: (st, el) => {
        if(st.winner) return el.innerHTML = `<h1>${state.players[st.winner].name} Won!</h1>`;
        el.innerHTML = `<div class="math-q">${st.q} = ?</div>`;
        const inp = document.createElement('input'); 
        inp.type = 'number';
        inp.oninput = () => {
            if(parseInt(inp.value) === st.ans) {
                game.updateState({winner: state.user.uid});
                game.announceWinner(state.user.uid);
            }
        };
        el.appendChild(inp);
    },

    // 9. MINI UNO
    r_uno: (st, el) => {
        const myHand = (st.hands || {})[state.user.uid] || [];
        
        // Top Card
        el.innerHTML = `<div class="uno-card" style="background:${game.u_col(st.top.c)}; font-size:2rem; margin:auto">${st.top.v}</div>`;
        el.innerHTML += `<p>Turn: ${state.players[st.turn].name}</p>`;

        // Hand
        const handDiv = document.createElement('div');
        handDiv.className = 'uno-hand';
        myHand.forEach((c, idx) => {
            const cd = document.createElement('div');
            cd.className = 'uno-card';
            cd.style.background = game.u_col(c.c);
            cd.innerText = c.v;
            cd.onclick = () => {
                if(st.turn !== state.user.uid) return;
                if(c.c === st.top.c || c.v === st.top.v) {
                    // Play card
                    myHand.splice(idx, 1);
                    const uids = Object.keys(state.players);
                    const next = uids[(uids.indexOf(st.turn)+1)%uids.length];
                    
                    st.hands[state.user.uid] = myHand;
                    game.updateState({top: c, hands: st.hands, turn: next});
                    
                    if(myHand.length === 0) { alert("UNO WIN!"); game.announceWinner(state.user.uid); game.reset(); }
                }
            };
            handDiv.appendChild(cd);
        });
        
        // Draw Button
        const drawBtn = document.createElement('button');
        drawBtn.innerText = "Draw Card";
        drawBtn.onclick = () => {
            if(st.turn !== state.user.uid) return;
            // Simplified draw logic (infinite deck)
            const newC = { c: ['R','G','B','Y'][Math.floor(Math.random()*4)], v: Math.floor(Math.random()*9)};
            st.hands[state.user.uid].push(newC);
            game.updateState({hands: st.hands});
        };
        
        el.appendChild(handDiv);
        el.appendChild(drawBtn);
    },
    u_col: (c) => c=='R'?'red':c=='G'?'green':c=='B'?'blue':'orange',

    // 10. TAP TARGET
    r_tap: (st, el) => {
        // Timer check
        if(Date.now() > st.end) {
            const w = Object.keys(st.scores).reduce((a, b) => st.scores[a] > st.scores[b] ? a : b);
            return el.innerHTML = `<h1>Winner: ${state.players[w].name}</h1>`;
        }
        
        el.innerHTML = `<h3>Score: ${st.scores?.[state.user.uid] || 0}</h3>`;
        const t = document.createElement('div');
        t.className = 'tap-target';
        t.style.left = st.x + '%'; t.style.top = st.y + '%';
        t.onmousedown = () => {
            const sc = (st.scores?.[state.user.uid] || 0) + 1;
            game.updateState({
                x: Math.random()*90, 
                y: Math.random()*90, 
                scores: {...(st.scores||{}), [state.user.uid]: sc}
            });
        };
        el.appendChild(t);
    }
};

// Start
app.init();
