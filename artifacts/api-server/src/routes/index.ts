import { Router, type IRouter } from "express";
import healthRouter from "./health";
import meRouter from "./me";
import calendarsRouter from "./calendars";
import sharedRouter from "./shared";
import { authRouter } from "../lib/auth";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(meRouter);
router.use(calendarsRouter);
router.use(sharedRouter);

export default router;
