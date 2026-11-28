export const battleScales = [2400,4800,8000] as const;
export const playbackSpeeds = [.25,1,2,4] as const;

export const PACE={
    footMarch:64, guardMarch:66, footRush:114, footFlee:90,
    horseWalk:70, horseTrot:140, horseSprint:235, sprintTicks:120,
    wagon:60, courier:200, maxFatiguePenalty:.15, strideLength:32,
    deploymentTicks:360, limberTicks:75
} as const;
export const RANGE={musket:560,effective:320,scatter:260,round:2500} as const;
