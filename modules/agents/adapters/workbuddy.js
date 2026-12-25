"use strict";
const { WORKBUDDY } = require("../workbuddy-sessions.js");

// Tencent's WorkBuddy runs CodeBuddy Code inside its app, which it starts itself and ships no command for, so nothing runs in the background: its app is where you paste.
// No link of its is known to open a conversation or a folder (its
module.exports = {
  name:"WorkBuddy", mono:"Wb", color:"#0052d9", role:"Build", desktopName:"WorkBuddy", installFrom:"workbuddy.ai",
  resolve:() => null,
  // 5.9.3 from workbuddy.ai is com.tencent.workbuddy.mac.
  macApp:{ names:["WorkBuddy"], bundle:["com.tencent.workbuddy.mac", "com.workbuddy.workbuddy"], from:"5.2" },
  windowsApp:{ names:["WorkBuddy"], from:"5.2" },
  appCounts:true, appFirst:true, hidden:() => WORKBUDDY.hidden,
};
