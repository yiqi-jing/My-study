# Java 基础练习（hello）

`04-Java/01-Java基础/hello` 是 Java 入门练习项目（由 VS Code Java 扩展的「Create Java Project」生成后补充）。

## 文件

| 文件 | 说明 |
|---|---|
| `src/App.java` | Hello World 入口：`public class App` |
| `src/ne.java` | LeetCode 17「电话号码的字母组合」的 Java 解法（`Solution` 类） |
| `src/name/news.java` | 同一题的 `package name` 版，带 `main` 方法可直接运行 |
| `.vscode/settings.json` | Java 项目配置：源目录 `src`、输出目录 `bin`、依赖目录 `lib` |

## 运行

在 VS Code 里打开 `src/App.java`，点击右上角 Run：输出 `Hello, World!`。

命令行（在 `04-Java/01-Java基础/hello` 下）：

```bash
mkdir -p bin
javac -encoding UTF-8 -d bin src/App.java
java -cp bin App

javac -encoding UTF-8 -d bin src/name/news.java
java -cp bin name.news
```

环境要求：JDK 8 或以上；仓库当前本机使用 `JAVA_HOME=F:\Java_JDK` (Temurin 1.8)。
