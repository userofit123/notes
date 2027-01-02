// The editor's commands that Notes adds (src/lib/findReplace.js, src/lib/textDirection.js), for the type check
import "@tiptap/core";
declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    notes: {
      setFind: (query: string, o?: any) => ReturnType; findStep: (dir?: number) => ReturnType;
      replaceCurrent: (text: string) => ReturnType; replaceAll: (text: string) => ReturnType;
      cycleTextDirection: () => ReturnType;
    };
  }
}
