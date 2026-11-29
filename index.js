import express from "express";
import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";

const client = new MongoClient(process.env.MONGODB_URI);

export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    return client;
  } catch (err) {
    console.dir(err);
  }
}
 const mongoClient = await connectToMongoDB();
 const db = mongoClient.db("Milestone-8-home-work");
 const collection = db.collection("products");


const app = express();
const port = 8000;

const information = [
  {
    name: "John Doe",
    age: 30,
    city: "New York"
  },
  {
    name: "Jane Smith",
    age: 25,
    city: "Los Angeles"
  },
  {
    name: "Bob Johnson",
    age: 35,
    city: "Chicago"
    },  {
    name: "Alice Brown",
    age: 28,
    city: "Houston"
  }
];



app.get("/", (req, res) => {
  res.send("Hello World!");
});

app.get("/ph", (req, res) => {
  res.send(information);

});

app.post("/products", async (req, res) => {
  res.send("POST request to the homepage");
  const data = req.body;
  const result = await productCollection.insertOne(data);
  res.send(result);
});
app.get("/products", async (req, res) => {
  const result = await productCollection.find().toArray();
  res.send(result);
});
app.get("/products/:id", async (req, res) => {
  const id = req.params.id;

  const query = { _id: new ObjectId(id) };

  const result = await productCollection.findOne(query);

  res.send(result);
}); 
app.patch("/products/:id", async (req, res) => {
  const id = req.params.id;

  const filter = { _id: new ObjectId(id) };

  const updatedDoc = {
    $set: req.body
  };

  const result = await productCollection.updateOne(filter, updatedDoc);

  res.send(result);
});
app.delete("/products/:id", async (req, res) => {
  const id = req.params.id;

  const query = { _id: new ObjectId(id) };

  const result = await productCollection.deleteOne(query);

  res.send(result);
});

app.listen(port, () => {
  console.log(`Example app listening on port ${port}`);
});




