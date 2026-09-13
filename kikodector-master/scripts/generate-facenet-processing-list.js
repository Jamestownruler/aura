const fs = require('fs');
const path = require('path');

// Path to Face-Images directory
const faceImagesDir = path.join(__dirname, '..', 'Face-Images');

// Student data from roster (manual copy to avoid TypeScript issues)
const rosterData = [
  { name: "Docdocil, Mc Jovan V.", id: "107924170382", gender: "M" },
  { name: "Paira, Sarah Jane C.", id: "107914160097", gender: "F" },
  { name: "Bantayaon, Aiden James A.", id: "402029160009", gender: "M" },
  { name: "Frani, Cyrille Mae E.", id: "107988160025", gender: "F" },
  { name: "De Lara, Ronn Gian C.", id: "402064160006", gender: "M" },
  { name: "Marco, Anico Paula D.", id: "107911160103", gender: "F" },
  { name: "Pakingan, Klein G.", id: "424257150038", gender: "M" },
  { name: "Gaitan, Melaine Jillian O.", id: "107911160079", gender: "F" },
  { name: "Semotin, Jillian D.", id: "107912160090", gender: "F" },
  { name: "Mendoza, Ethan Kerr", id: "401909160013", gender: "M" },
  { name: "Rodrin, Shane Ann A.", id: "107914160040", gender: "F" },
  { name: "De Galicia, Nathaniel Kyle P.", id: "107914160047", gender: "M" },
  { name: "Llamas, Ma. Ysabella D.", id: "107902160274", gender: "F" },
  { name: "Habla, Ron Clarence G.", id: "401907160020", gender: "M" },
  { name: "Fenellere, Fretzie Jel D.", id: "107914160034", gender: "F" },
  { name: "Dela Cuesta, Prince Z. Zachary M.", id: "1070114160064", gender: "M" },
  { name: "Ignaco, Solenn Angela P.", id: "107402160314", gender: "F" },
  { name: "San Gaspar, Kriz Carmelle P.", id: "136485160271", gender: "F" },
  { name: "Roman, Bryiel Sabrina", id: "107906160060", gender: "F" },
  { name: "Yangorin, Marc Elric T.", id: "107961160123", gender: "M" },
  { name: "Caguimbal, Jayemy Chloe F.", id: "401954160030", gender: "F" },
  { name: "Sibbaluca, Kylie Kier T.", id: "406669150161", gender: "F" },
  { name: "Tiopez, Jaden S.", id: "107963160040", gender: "M" },
  { name: "Santos, Yhasmine Micah F.", id: "107911160023", gender: "F" },
  { name: "Antiola, Alexander B.", id: "107901160027", gender: "M" },
  { name: "Garcia, Darshen Icah B.", id: "108018160116", gender: "F" },
  { name: "Abante, Rheiven Nicole B.", id: "107911160019", gender: "F" },
  { name: "Nati, Alexis", id: "107901150180", gender: "M" },
  { name: "Ramos, Joezer F.", id: "107924160150", gender: "M" },
];

// Generate processing list
const students = rosterData.map(student => {
  // Look for image file in Face-Images directory
  const imageFiles = fs.readdirSync(faceImagesDir);
  const matchingFile = imageFiles.find(file => 
    file.includes(student.id) || 
    file.includes(student.name.split(',')[0].toLowerCase().replace(/\s+/g, '_'))
  );

  return {
    lrn: student.id,
    name: student.name,
    imageFile: matchingFile || `${student.id}.jpg`
  };
});

const processingList = {
  students,
  model: 'facenet',
  inputSize: 160,
  embeddingDim: 512,
  generatedAt: new Date().toISOString()
};

// Write to file
const outputPath = path.join(__dirname, '..', 'facenet-processing-list.json');
fs.writeFileSync(outputPath, JSON.stringify(processingList, null, 2));

console.log(`Generated facenet-processing-list.json with ${students.length} students`);
console.log(`Output: ${outputPath}`);
