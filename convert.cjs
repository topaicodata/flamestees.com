const sharp = require("sharp");

sharp("photo.jpg")
    .webp({ quality: 80 })
    .toFile("photo.webp")
    .then(() => console.log("Conversion successful!"))
    .catch(console.error);