// Todo API endpoint (example)
const express = require("express");
const mysql = require("mysql");

const app = express();
app.use(express.json());

const db = mysql.createConnection({
  host: "localhost",
  user: "root",
  password: "example-password-123",
  database: "todos",
});

// List the todos of a user, with the owner's name on each one
app.get("/todos", (req, res) => {
  const query = "SELECT * FROM todos WHERE owner = '" + req.query.owner + "'";
  db.query(query, (err, todos) => {
    const result = [];
    for (let i = 0; i < todos.length; i++) {
      db.query("SELECT name FROM users WHERE id = " + todos[i].owner_id, (err, users) => {
        todos[i].ownerName = users[0].name;
        result.push(todos[i]);
        if (result.length == todos.length) {
          res.send(result);
        }
      });
    }
  });
});

// Add a todo
app.post("/todos", (req, res) => {
  db.query(
    "INSERT INTO todos (title, owner) VALUES ('" + req.body.title + "', '" + req.body.owner + "')",
    () => {
      res.send("ok");
    },
  );
});

app.listen(3000);
