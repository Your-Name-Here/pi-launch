const args = process.argv.slice(2);
const promptIndex = args.indexOf("-p");
if (promptIndex >= 0 && args[promptIndex + 1]) console.log(args[promptIndex + 1]);
else console.log("fake pi");
