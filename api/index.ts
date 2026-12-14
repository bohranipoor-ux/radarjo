import serverless from "serverless-http";
import { createApp } from "../server.ts";

const app = createApp();

export default serverless(app);
