
import express from "express";
import cors from "cors";
import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";
import { jwtVerify, createRemoteJWKSet } from "jose";

const app = express();

// ======================================
// ENVIRONMENT VALIDATION
// ======================================

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.DB_NAME || "kindconnect";
const AUTH_URL = process.env.BETTER_AUTH_URL;

if (!MONGODB_URI) {
  throw new Error("MONGODB_URI is missing.");
}

if (!AUTH_URL) {
  throw new Error("BETTER_AUTH_URL is missing.");
}

const authURL = new URL(AUTH_URL).origin;

// ======================================
// CORS CONFIGURATION
// ======================================

const allowedOrigins = [
  "http://localhost:3000",
  "https://kindconnect-client-01.vercel.app",
];

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      console.error("Blocked by CORS:", origin);
      return callback(new Error("Not allowed by CORS"));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.use(express.json({ limit: "10kb" }));

// ======================================
// MONGODB CONNECTION
// ======================================

const client = new MongoClient(MONGODB_URI);

let db;
let eventsCollection;
let joinedEventsCollection;
let subscribersCollection;
let dbConnectionPromise;

async function connectDB() {
  if (db) return db;

  if (!dbConnectionPromise) {
    dbConnectionPromise = (async () => {
      await client.connect();

      db = client.db(DB_NAME);

      eventsCollection = db.collection("events");
      joinedEventsCollection = db.collection("joinedEvents");
      subscribersCollection = db.collection("subscribers");

      await Promise.all([
        joinedEventsCollection.createIndex(
          { userId: 1, eventId: 1 },
          { unique: true }
        ),
        joinedEventsCollection.createIndex({
          userId: 1,
          joinedAt: -1,
        }),
        eventsCollection.createIndex({
          creatorId: 1,
          createdAt: -1,
        }),
        eventsCollection.createIndex({ eventDate: 1 }),
        eventsCollection.createIndex({ createdAt: -1 }),
        subscribersCollection.createIndex(
          { email: 1 },
          { unique: true }
        ),
      ]);

      console.log("MongoDB connected successfully!");
      console.log("Database:", DB_NAME);

      return db;
    })().catch((error) => {
      db = undefined;
      eventsCollection = undefined;
      joinedEventsCollection = undefined;
      subscribersCollection = undefined;
      dbConnectionPromise = null;
      throw error;
    });
  }

  return dbConnectionPromise;
}

// Connect database before processing API routes.
app.use(async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (error) {
    console.error("Database connection error:", error);

    return res.status(503).json({
      success: false,
      message: "Database connection failed. Please try again.",
    });
  }
});

// ======================================
// BETTERAUTH JWT CONFIGURATION
// ======================================

const JWKS = createRemoteJWKSet(
  new URL("/api/auth/jwks", authURL)
);

// ======================================
// JWT VERIFICATION MIDDLEWARE
// ======================================

async function verifyAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader?.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Please login first.",
      });
    }

    const token = authHeader.slice(7).trim();

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Authentication token is missing.",
      });
    }

    const { payload } = await jwtVerify(token, JWKS, {
      issuer: authURL,
      audience: authURL,
    });

    if (!payload.sub) {
      return res.status(401).json({
        success: false,
        message: "User information is missing from the token.",
      });
    }

    req.user = {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
    };

    return next();
  } catch (error) {
    console.error("========== JWT VERIFICATION ERROR ==========");
    console.error("Error name:", error.name);
    console.error("Error message:", error.message);
    console.error("Error code:", error.code);
    console.error("============================================");

    return res.status(401).json({
      success: false,
      message: "Invalid or expired token. Please login again.",
    });
  }
}

// ======================================
// EVENT DATE VALIDATION
// ======================================

function isValidDateFormat(dateString) {
  if (
    typeof dateString !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dateString)
  ) {
    return false;
  }

  const [year, month, day] = dateString.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

// ======================================
// EVENT VALIDATION
// ======================================

function validateEventData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return "Invalid request data.";
  }

  const {
    title,
    description,
    type,
    thumbnail,
    location,
    eventDate,
  } = data;

  if (
    typeof title !== "string" ||
    !title.trim() ||
    typeof description !== "string" ||
    !description.trim() ||
    typeof type !== "string" ||
    !type.trim() ||
    typeof thumbnail !== "string" ||
    !thumbnail.trim() ||
    typeof location !== "string" ||
    !location.trim() ||
    !eventDate
  ) {
    return "Please fill in all fields.";
  }

  if (
    title.trim().length > 150 ||
    description.trim().length > 5000 ||
    type.trim().length > 100 ||
    location.trim().length > 250
  ) {
    return "Some fields exceed the allowed character limit.";
  }

  if (!isValidDateFormat(eventDate)) {
    return "Please enter a valid event date.";
  }

  const selectedDate = new Date(`${eventDate}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  if (selectedDate < today) {
    return "Event date cannot be in the past.";
  }

  try {
    const imageURL = new URL(thumbnail.trim());

    if (!["http:", "https:"].includes(imageURL.protocol)) {
      return "Please enter a valid image URL.";
    }
  } catch {
    return "Please enter a valid image URL.";
  }

  return null;
}

// ======================================
// HOME ROUTE
// ======================================

app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "KindConnect API is running!",
  });
});

// ======================================
// HEALTH CHECK
// ======================================

app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    database: db ? "Connected" : "Disconnected",
  });
});

// ======================================
// NEWSLETTER SUBSCRIPTION
// ======================================

app.post("/api/newsletter", async (req, res) => {
  try {
    const { email } = req.body || {};

    if (typeof email !== "string" || !email.trim()) {
      return res.status(400).json({
        success: false,
        message: "Please enter your email address.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailRegex.test(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid email address.",
      });
    }

    const existingSubscriber = await subscribersCollection.findOne({
      email: normalizedEmail,
    });

    if (existingSubscriber) {
      return res.status(409).json({
        success: false,
        message: "This email is already subscribed!",
      });
    }

    await subscribersCollection.insertOne({
      email: normalizedEmail,
      subscribedAt: new Date(),
    });

    return res.status(201).json({
      success: true,
      message: "Thank you for subscribing!",
    });
  } catch (error) {
    console.error("Newsletter error:", error);

    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "This email is already subscribed!",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Something went wrong. Please try again.",
    });
  }
});

// ======================================
// CREATE EVENT
// ======================================

app.post("/api/events", verifyAuth, async (req, res) => {
  try {
    const validationError = validateEventData(req.body);

    if (validationError) {
      return res.status(400).json({
        success: false,
        message: validationError,
      });
    }

    const {
      title,
      description,
      type,
      thumbnail,
      location,
      eventDate,
    } = req.body;

    if (!req.user.id || !req.user.email) {
      return res.status(401).json({
        success: false,
        message: "User information is missing from the token.",
      });
    }

    const newEvent = {
      title: title.trim(),
      description: description.trim(),
      type: type.trim(),
      thumbnail: new URL(thumbnail.trim()).href,
      location: location.trim(),
      eventDate,
      creatorId: req.user.id,
      creatorEmail: req.user.email,
      createdAt: new Date(),
    };

    const result = await eventsCollection.insertOne(newEvent);

    return res.status(201).json({
      success: true,
      message: "Event created successfully!",
      eventId: result.insertedId,
    });
  } catch (error) {
    console.error("Create event error:", error);

    return res.status(500).json({
      success: false,
      message: "Something went wrong while creating the event.",
    });
  }
});

// ======================================
// GET MY CREATED EVENTS
// ======================================

app.get("/api/my-events", verifyAuth, async (req, res) => {
  try {
    const events = await eventsCollection
      .find({ creatorId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray();

    return res.status(200).json({
      success: true,
      message: "Your events fetched successfully.",
      events,
      count: events.length,
    });
  } catch (error) {
    console.error("Fetch my events error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch your events.",
    });
  }
});

// ======================================
// GET RECENT 6 UPCOMING EVENTS
// ======================================

app.get("/api/recent-events", async (req, res) => {
  try {
    const today = new Date();

    const todayString = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-");

    const events = await eventsCollection
      .find({ eventDate: { $gte: todayString } })
      .sort({ createdAt: -1 })
      .limit(6)
      .toArray();

    return res.status(200).json({
      success: true,
      events,
      count: events.length,
    });
  } catch (error) {
    console.error("Fetch recent events error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch recent events.",
    });
  }
});

// ======================================
// GET ALL UPCOMING EVENTS
// ======================================

app.get("/api/events", async (req, res) => {
  try {
    const today = new Date();

    const todayString = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-");

    const events = await eventsCollection
      .find({ eventDate: { $gte: todayString } })
      .sort({ eventDate: 1 })
      .toArray();

    return res.status(200).json({
      success: true,
      events,
      count: events.length,
    });
  } catch (error) {
    console.error("Fetch events error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch upcoming events.",
    });
  }
});

// ======================================
// UPDATE MY EVENT
// ======================================

app.put("/api/events/:id", verifyAuth, async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid event ID.",
      });
    }

    const validationError = validateEventData(req.body);

    if (validationError) {
      return res.status(400).json({
        success: false,
        message: validationError,
      });
    }

    const {
      title,
      description,
      type,
      thumbnail,
      location,
      eventDate,
    } = req.body;

    const result = await eventsCollection.updateOne(
      {
        _id: new ObjectId(id),
        creatorId: req.user.id,
      },
      {
        $set: {
          title: title.trim(),
          description: description.trim(),
          type: type.trim(),
          thumbnail: new URL(thumbnail.trim()).href,
          location: location.trim(),
          eventDate,
          updatedAt: new Date(),
        },
      }
    );

    if (result.matchedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "Event not found or you are not authorized to update it.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Event updated successfully!",
    });
  } catch (error) {
    console.error("Update event error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to update event.",
    });
  }
});

// ======================================
// DELETE MY EVENT
// ======================================

app.delete("/api/events/:id", verifyAuth, async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid event ID.",
      });
    }

    const result = await eventsCollection.deleteOne({
      _id: new ObjectId(id),
      creatorId: req.user.id,
    });

    if (result.deletedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "Event not found or you are not authorized to delete it.",
      });
    }

    await joinedEventsCollection.deleteMany({ eventId: id });

    return res.status(200).json({
      success: true,
      message: "Event deleted successfully!",
    });
  } catch (error) {
    console.error("Delete event error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to delete event.",
    });
  }
});

// ======================================
// JOIN EVENT
// ======================================

app.post("/api/events/:id/join", verifyAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid event ID.",
      });
    }

    const event = await eventsCollection.findOne({
      _id: new ObjectId(id),
    });

    if (!event) {
      return res.status(404).json({
        success: false,
        message: "Event not found.",
      });
    }

    const today = new Date();

    const todayString = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-");

    if (event.eventDate < todayString) {
      return res.status(400).json({
        success: false,
        message: "This event has already passed.",
      });
    }

    const existingJoin = await joinedEventsCollection.findOne({
      userId,
      eventId: id,
    });

    if (existingJoin) {
      return res.status(409).json({
        success: false,
        message: "You have already joined this event.",
      });
    }

    await joinedEventsCollection.insertOne({
      userId,
      eventId: id,
      joinedAt: new Date(),
    });

    return res.status(201).json({
      success: true,
      message: "You have successfully joined the event!",
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "You have already joined this event.",
      });
    }

    console.error("Join Event Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to join event.",
    });
  }
});

// ======================================
// LEAVE EVENT
// ======================================

app.delete("/api/events/:id/leave", verifyAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid event ID.",
      });
    }

    const event = await eventsCollection.findOne({
      _id: new ObjectId(id),
    });

    if (!event) {
      return res.status(404).json({
        success: false,
        message: "Event not found.",
      });
    }

    const result = await joinedEventsCollection.deleteOne({
      userId,
      eventId: id,
    });

    if (result.deletedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "You have not joined this event.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "You have successfully left the event!",
    });
  } catch (error) {
    console.error("Leave Event Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to leave event. Please try again.",
    });
  }
});

// ======================================
// GET MY JOINED EVENTS
// ======================================

app.get("/api/joined-events", verifyAuth, async (req, res) => {
  try {
    const userId = req.user.id;

    const joinedRecords = await joinedEventsCollection
      .find({ userId })
      .sort({ joinedAt: -1 })
      .toArray();

    if (joinedRecords.length === 0) {
      return res.status(200).json({
        success: true,
        message: "You have not joined any events yet.",
        events: [],
        count: 0,
      });
    }

    const eventIds = joinedRecords
      .filter((record) => ObjectId.isValid(record.eventId))
      .map((record) => new ObjectId(record.eventId));

    const events = await eventsCollection
      .find({ _id: { $in: eventIds } })
      .toArray();

    const joinedEvents = events
      .map((event) => {
        const joinedRecord = joinedRecords.find(
          (record) => record.eventId === event._id.toString()
        );

        return {
          ...event,
          joinedAt: joinedRecord?.joinedAt || null,
        };
      })
      .sort((a, b) => a.eventDate.localeCompare(b.eventDate));

    return res.status(200).json({
      success: true,
      message: "Joined events fetched successfully.",
      events: joinedEvents,
      count: joinedEvents.length,
    });
  } catch (error) {
    console.error("Fetch joined events error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch joined events.",
    });
  }
});

// ======================================
// GET SINGLE EVENT DETAILS
// ======================================

app.get("/api/events/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid event ID.",
      });
    }

    const event = await eventsCollection.findOne({
      _id: new ObjectId(id),
    });

    if (!event) {
      return res.status(404).json({
        success: false,
        message: "Event not found.",
      });
    }

    return res.status(200).json({
      success: true,
      event,
    });
  } catch (error) {
    console.error("Fetch event details error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch event details.",
    });
  }
});

// ======================================
// API NOT FOUND HANDLER
// ======================================

app.use((req, res) => {
  return res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
});

// ======================================
// GLOBAL ERROR HANDLER
// ======================================

app.use((error, req, res, next) => {
  console.error("Global API error:", error.message);

  if (res.headersSent) {
    return next(error);
  }

  if (
    error instanceof SyntaxError &&
    error.status === 400 &&
    "body" in error
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid JSON request body.",
    });
  }

  if (error.type === "entity.too.large" || error.status === 413) {
    return res.status(413).json({
      success: false,
      message: "Request body is too large.",
    });
  }

  return res.status(500).json({
    success: false,
    message: "Internal server error. Please try again later.",
  });
});

export default app;
