import Fraction from "fraction.js";
import newFraction from "../fraction.mjs"
import { removeUndefineds } from "../util.mts";

export default {
    sam(fraction: Fraction) {
        return fraction.floor();
    },
    nextSam(fraction: Fraction) {
        return this.sam(fraction).add(1);
    },
    cyclePos(fraction: Fraction) {
        return fraction.sub(this.sam(fraction));
    },
    max(other: Fraction, fraction: Fraction) {
        return fraction.gt(other) ? fraction : other;
    },
    min(other: Fraction, fraction: Fraction) {
        return fraction.lt(other) ? fraction : other;
    },
    show(/* excludeWhole = false */fraction: Fraction) {
        // return this.toFraction(excludeWhole);
        return fraction.s * fraction.n + '/' + fraction.d;
    },
    gcd(...fractions: Fraction[]) {
        fractions = removeUndefineds(fractions);
        if (fractions.length === 0) {
            return undefined;
        }

        return fractions.reduce((gcd, fraction) => gcd.gcd(fraction), newFraction(1));
    }
}