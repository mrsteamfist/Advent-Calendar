import { Router, type IRouter } from "express";
import healthRouter from "./health";
import meRouter from "./me";
import calendarsRouter from "./calendars";
import sharedRouter from "./shared";
import billingRouter from "./billing";

const router: IRouter = Router();

router.use(healthRouter);
router.use(meRouter);
router.use(calendarsRouter);
router.use(sharedRouter);
router.use(billingRouter);

export default router;
