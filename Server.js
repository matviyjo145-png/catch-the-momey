const express = require("express");
const http = require("http");
const path = require("path");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 10000;

const app = express();
const server = http.createServer(app);

app.use(express.static(path.join(__dirname, "public")));

app.get("/health", (req, res) => {
    res.json({
        online: true,
        rooms: rooms.size
    });
});

const wss = new WebSocketServer({
    server
});

const rooms = new Map();

const GAME_TIME = 120;

function send(ws, data) {

    if (ws.readyState === 1) {
        ws.send(JSON.stringify(data));
    }
}

function broadcast(room, data) {

    room.players.forEach(player => {
        send(player.ws, data);
    });
}

function generateRoomCode() {

    let code;

    do {

        code =
            Math.floor(
                100000 +
                Math.random() * 900000
            ).toString();

    } while (rooms.has(code));

    return code;
}

function startGame(room) {

    if (
        room.started ||
        room.players.length !== 2
    ) {
        return;
    }

    room.started = true;
    room.time = GAME_TIME;
    room.score = 0;
    room.objects = [];
    room.nextObjectId = 1;

    broadcast(room, {
        type: "gameStart",
        time: room.time
    });

    room.timer = setInterval(() => {

        if (!rooms.has(room.code)) {
            return;
        }

        room.time--;

        broadcast(room, {
            type: "timer",
            time: room.time
        });

        if (room.time <= 0) {

            finishGame(room);
        }

    }, 1000);
}

function finishGame(room) {

    if (room.timer) {

        clearInterval(room.timer);
        room.timer = null;
    }

    room.started = false;

    broadcast(room, {
        type: "gameOver",
        score: room.score
    });

    room.objects = [];
}

function createObject(room, minus) {

    const object = {

        id: room.nextObjectId++,

        x:
            Math.random() *
            768,

        y: 105,

        minus: !!minus
    };

    room.objects.push(object);

    broadcast(room, {
        type: "object",
        object
    });
}

wss.on("connection", ws => {

    ws.room = null;
    ws.playerId = null;

    send(ws, {
        type: "connected"
    });

    ws.on("message", raw => {

        let data;

        try {

            data =
                JSON.parse(
                    raw.toString()
                );

        } catch {

            send(ws, {
                type: "error",
                message:
                    "Помилка даних."
            });

            return;
        }

        /* =========================
           СТВОРЕННЯ КІМНАТИ
        ========================= */

        if (
            data.type ===
            "createRoom"
        ) {

            if (ws.room) return;

            const code =
                generateRoomCode();

            const room = {

                code,

                players: [],

                started: false,

                time: GAME_TIME,

                score: 0,

                objects: [],

                nextObjectId: 1,

                timer: null
            };

            rooms.set(
                code,
                room
            );

            const player = {

                ws,

                id: 1,

                role: "catcher",

                x: 350
            };

            room.players.push(
                player
            );

            ws.room = room;
            ws.playerId = 1;

            send(ws, {

                type:
                    "roomCreated",

                room: code,

                playerId: 1,

                role:
                    "catcher"
            });

            return;
        }

        /* =========================
           ПРИЄДНАННЯ
        ========================= */

        if (
            data.type ===
            "joinRoom"
        ) {

            const code =
                String(
                    data.room || ""
                ).trim();

            const room =
                rooms.get(code);

            if (!room) {

                send(ws, {

                    type: "error",

                    message:
                        "❌ Кімнату не знайдено."
                });

                return;
            }

            if (
                room.players.length >= 2
            ) {

                send(ws, {

                    type: "error",

                    message:
                        "❌ Кімната вже заповнена."
                });

                return;
            }

            const player = {

                ws,

                id: 2,

                role: "shooter",

                x: 350
            };

            room.players.push(
                player
            );

            ws.room = room;
            ws.playerId = 2;

            send(ws, {

                type:
                    "roomJoined",

                room: code,

                playerId: 2,

                role:
                    "shooter"
            });

            broadcast(room, {

                type:
                    "players",

                count:
                    room.players.length
            });

            startGame(room);

            return;
        }

        const room =
            ws.room;

        if (!room) return;

        const player =
            room.players.find(
                p =>
                    p.id ===
                    ws.playerId
            );

        if (!player) return;

        /* =========================
           РУХ
        ========================= */

        if (
            data.type ===
            "position"
        ) {

            player.x =
                Number(data.x) || 0;

            player.x =
                Math.max(
                    0,
                    Math.min(
                        768,
                        player.x
                    )
                );

            broadcast(room, {

                type:
                    "position",

                playerId:
                    player.id,

                x:
                    player.x
            });

            return;
        }

        /* =========================
           ПОСТРІЛ
        ========================= */

        if (
            data.type ===
            "shoot"
        ) {

            if (
                player.role !==
                "shooter"
            ) {
                return;
            }

            if (!room.started) {
                return;
            }

            createObject(
                room,
                !!data.minus
            );

            return;
        }

        /* =========================
           ЛОВЛЯ
        ========================= */

        if (
            data.type ===
            "catch"
        ) {

            if (
                player.role !==
                "catcher"
            ) {
                return;
            }

            const id =
                Number(data.id);

            const index =
                room.objects.findIndex(
                    object =>
                        object.id === id
                );

            if (index === -1) {
                return;
            }

            const object =
                room.objects[index];

            const catcherLeft =
                player.x;

            const catcherRight =
                player.x + 100;

            const objectLeft =
                object.x;

            const objectRight =
                object.x + 32;

            if (
                objectRight >=
                    catcherLeft &&
                objectLeft <=
                    catcherRight
            ) {

                room.objects.splice(
                    index,
                    1
                );

                if (object.minus) {

                    room.score -= 2;

                    if (
                        room.score < 0
                    ) {
                        room.score = 0;
                    }

                } else {

                    room.score++;
                }

                broadcast(room, {

                    type:
                        "score",

                    score:
                        room.score,

                    objectId:
                        object.id
                });
            }

            return;
        }

        /* =========================
           ВИХІД
        ========================= */

        if (
            data.type ===
            "leave"
        ) {

            finishGame(room);

            rooms.delete(
                room.code
            );
        }

    });

    ws.on("close", () => {

        const room =
            ws.room;

        if (!room) return;

        broadcast(room, {

            type:
                "opponentLeft"
        });

        if (room.timer) {

            clearInterval(
                room.timer
            );
        }

        rooms.delete(
            room.code
        );
    });

});

server.listen(
    PORT,
    "0.0.0.0",
    () => {

        console.log(
            `Server started on port ${PORT}`
        );

    }
);
