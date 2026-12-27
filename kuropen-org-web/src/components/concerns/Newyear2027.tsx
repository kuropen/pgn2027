import { useEffect, useState } from "react";
import RightArrow from '../../assets/icons/right.svg?react';

export function Newyear2027() {
    const [isShown, setIsShown] = useState(false);

    const isDebug = false as const;
    useEffect(() => {
        const currentDate = new Date();
        setIsShown(isDebug || currentDate.getFullYear() === 2027);
    }, []);

    if (!isShown) {
        return (<></>)
    }

    return (
        <section className="my-8 p-4 border border-fuchsia-600 rounded-xl flex flex-col gap-4">
            <a href="/2027/" className="p-2 border border-fuchsia-600 rounded-xl flex gap-2 items-center hover:bg-fuchsia-600 hover:text-gray-100">
			<p className="grow">Happy New Year!</p>
			<RightArrow role="presentation" />
		</a>
        </section>
    )
}
