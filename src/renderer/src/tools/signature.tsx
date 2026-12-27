import type { ToolAction, ZakToolId } from '@shared/tools'

/**
 * The « Signature Zak » icons of Zak's own tools (kits of December 1st 2026, docs/brand/icons):
 * real vector paths, drawn in the page so that their colors come from the theme. Each shape has a
 * role (`zi-primary`, `zi-secondary`…) that styles.css fills from Zak's color tokens: the icons
 * follow the light and dark themes, private windows and the colors chosen on zak://appearance.
 * Don't redraw them: the capture's lens is a plain violet disc, on purpose.
 */
/**
 * A drawing of the kit: one per tool, the eyedropper (the second action of « Couleurs ») and the
 * robot of the AI assistant (December 17th 2026). « Ressources » (December 27th 2026) was drawn for
 * the tool in the kit's style: a bookmark, not part of the kit's files.
 */
export type SignatureIconName = ZakToolId | 'pipette' | 'ai'

const SHAPES: Record<SignatureIconName, JSX.Element> = {
  screenshot: (
    <g transform="translate(-39.84483 -266.48276) scale(0.948276)">
      <path className="zi-signal" d="M213 340 V334 Q213 324 223 324 H249 Q259 324 259 334 V340 Z" />
      <path className="zi-primary" d="M63 315 C91 337 119 322 145 318 C171 312 195 324 201 349 H255 C279 349 292 364 292 388 V479 C292 504 279 517 254 517 H101 C76 517 63 504 63 480 V403 C63 391 71 384 86 381 C73 379 66 367 63 351 C74 361 86 365 98 366 C79 361 70 347 65 333 C73 344 84 350 96 352 C78 345 68 331 63 315 Z" />
      <circle className="zi-contrast" cx="178.5" cy="435.5" r="67" />
      <circle className="zi-secondary" cx="178.5" cy="435.5" r="56" />
    </g>
  ),
  record: (
    <g transform="translate(-326.63519 -264.78970) scale(0.944206)">
      <path className="zi-primary" d="M375 330 C405 351 454 339 498 341 C525 341 544 357 544 383 V407 L579 381 V472 L544 450 V467 C544 491 530 504 506 504 H406 C382 504 367 492 367 471 V422 C367 410 374 404 389 400 C375 396 370 385 367 369 C381 380 397 384 411 385 C392 381 382 369 376 353 C386 361 399 367 413 367 C391 361 379 348 375 330 Z" />
      <path className="zi-signal" d="M579 383 L586 379 Q596 375 596 387 V465 Q596 476 588 472 L579 468 Z" />
      <path className="zi-secondary" d="M432 375 L504 417 Q518 425 505 435 L432 476 C429 464 434 454 443 448 C432 448 429 441 430 432 C437 439 445 442 453 442 C437 435 432 425 432 414 C440 423 449 428 458 430 C443 422 432 412 432 400 C438 405 443 409 449 410 C435 402 430 390 432 375 Z" />
    </g>
  ),
  translate: (
    <g transform="translate(-539.73438 -236.37500) scale(0.859375)">
      <path className="zi-secondary" d="M783 381 C819 374 857 379 879 399 C899 417 904 448 891 469 C887 477 881 482 874 487 C883 503 886 523 889 543 C867 527 847 520 820 521 C777 525 748 507 739 478 C730 450 746 408 783 381 Z" />
      <path className="zi-primary" d="M651 332 C672 340 696 319 723 310 C752 300 786 303 807 323 C826 341 832 366 820 391 C807 419 781 432 744 430 C711 429 686 443 665 466 C667 444 671 421 680 402 C667 400 659 391 655 379 C670 386 681 386 694 384 C673 382 661 372 655 358 C666 365 677 366 690 366 C671 359 658 347 651 332 Z" />
      <path className="zi-contrast" fillRule="evenodd" d="M718 396 L739 330 H755 L780 396 H764 L759 382 H736 L732 396 Z M740 370 H755 L747 346 Z" />
      <path className="zi-ink" fillRule="evenodd" d="M836 419 H847 V431 H876 V442 H864 C860 454 854 465 846 474 C854 480 864 485 875 488 L870 499 C857 495 846 489 837 482 C827 490 816 496 804 500 L799 489 C811 485 821 480 829 474 C820 465 814 455 810 442 H799 V431 H836 Z M822 442 C825 452 831 460 837 467 C844 460 849 451 852 442 Z" />
    </g>
  ),
  colors: (
    <g transform="translate(-896.43478 -270.86957) scale(0.956522)">
      <path className="zi-primary" d="M961 501 C966 461 977 405 1001 361 C1021 325 1042 305 1064 306 C1081 306 1095 316 1098 329 C1102 343 1093 352 1077 360 C1034 382 994 440 961 501 Z" />
      <path className="zi-secondary" d="M962 505 C982 454 1019 402 1054 376 C1082 355 1117 354 1143 365 C1165 374 1181 387 1183 401 C1185 417 1174 430 1158 433 C1145 436 1133 425 1111 428 C1061 434 1007 468 962 505 Z" />
      <path className="zi-accent" d="M968 504 C1009 464 1056 440 1105 440 C1147 436 1181 455 1183 481 C1185 505 1165 518 1147 516 C1083 509 1020 482 968 504 Z" />
      <path className="zi-signal" d="M957 531 L963 510 C965 500 977 495 990 502 C976 509 967 519 957 531 Z" />
    </g>
  ),
  cookies: (
    <g transform="translate(-1195.39207 -277.59471) scale(0.969163)">
      <path className="zi-primary" d="M1396 308 C1345 300 1296 324 1273 362 C1253 394 1249 434 1264 470 C1282 511 1321 535 1364 530 C1409 528 1447 505 1465 469 C1479 442 1479 409 1470 382 C1454 395 1436 392 1428 380 C1416 385 1404 380 1398 370 C1386 359 1389 344 1399 334 C1392 325 1391 316 1396 308 Z" />
      <path className="zi-accent" d="M1321 524 C1359 513 1386 475 1420 460 C1437 452 1454 450 1471 453 C1459 495 1420 526 1375 530 C1356 533 1337 531 1321 524 Z" />
      <path className="zi-signal" d="M1399 370 C1387 357 1388 341 1394 329 C1403 316 1421 318 1436 324 C1417 330 1400 345 1399 370 Z" />
      <path className="zi-contrast" d="M1345 371 C1354 366 1368 370 1367 379 C1367 391 1360 402 1351 402 C1341 400 1336 390 1338 381 C1339 376 1341 373 1345 371 Z" />
      <path className="zi-contrast" d="M1304 420 C1313 414 1323 419 1328 427 C1334 437 1327 446 1316 450 C1305 453 1292 450 1293 439 C1294 431 1298 423 1304 420 Z" />
      <path className="zi-contrast" d="M1385 414 C1392 408 1403 415 1405 425 C1409 435 1404 445 1395 447 C1385 447 1375 442 1374 433 C1373 425 1378 418 1385 414 Z" />
    </g>
  ),
  pipette: (
    <g transform="translate(16 14) scale(.44)">
      <path className="zi-primary" fillRule="evenodd" d="M253 116 L337 200 L216 321 C208 329 201 334 190 339 C165 350 132 361 100 369 C90 372 83 365 86 355 C95 323 106 291 116 268 C121 257 126 249 135 240 Z M266 143 L310 187 L199 298 C193 304 188 309 179 313 C160 322 136 331 112 339 C120 315 128 290 137 272 C141 264 145 259 152 252 Z" />
      <path className="zi-secondary" d="M291 83 L352 22 C375 -1 410 -3 434 20 C458 43 459 78 435 103 L373 165 Z" />
      <path className="zi-primary" d="M271 70 C276 65 282 65 287 70 L385 168 C390 173 390 179 385 184 L359 210 C354 215 348 215 343 210 L245 112 C240 107 240 101 245 96 Z" />
      <path className="zi-signal" d="M95 394 C79 394 64 434 59 469 C54 496 70 510 94 510 C118 510 134 496 129 469 C124 434 111 394 95 394 Z" />
    </g>
  ),
  resources: (
    <>
      <path className="zi-secondary" d="M120 38H190C207 38 218 49 218 66V196C218 207 206 212 198 205L120 150Z" />
      <path className="zi-primary" d="M20 28C38 42 58 44 84 44H142C160 44 171 55 171 73V218C171 231 157 237 147 229L109 199C105 196 101 196 97 199L59 229C49 237 35 231 35 218V92C27 87 21 79 18 69C27 76 34 79 42 79C29 69 22 52 20 28Z" />
      <path className="zi-contrast" d="M66 86H140C145 86 148 89 148 94C148 99 145 102 140 102H66C61 102 58 99 58 94C58 89 61 86 66 86Z M66 122H118C123 122 126 125 126 130C126 135 123 138 118 138H66C61 138 58 135 58 130C58 125 61 122 66 122Z" />
      <path className="zi-signal" d="M196 146C199 146 200 149 203 156C207 167 211 171 222 175C229 178 232 179 232 182C232 185 229 186 222 189C211 193 207 197 203 208C200 215 199 218 196 218C193 218 192 215 189 208C185 197 181 193 170 189C163 186 160 185 160 182C160 179 163 178 170 175C181 171 185 167 189 156C192 149 193 146 196 146Z" />
    </>
  ),
  ai: (
    <>
      <path className="zi-secondary" d="M49 124H42C30 124 23 131 23 144V166C23 179 30 186 42 186H49Z M207 124H214C226 124 233 131 233 144V166C233 179 226 186 214 186H207Z" />
      <rect className="zi-primary" x="120" y="40" width="16" height="53" rx="8" />
      <path className="zi-signal" d="M128 10C131 10 132 13 134 18C137 26 140 29 148 32C153 34 155 34 155 37C155 40 153 41 148 43C140 46 137 49 134 57C132 62 131 64 128 64C125 64 124 62 122 57C119 49 116 46 108 43C103 41 101 40 101 37C101 34 103 34 108 32C116 29 119 26 122 18C124 13 125 10 128 10Z" />
      <path className="zi-primary" d="M27 55C47 71 67 73 97 73H172C197 73 212 88 212 113V201C212 226 197 241 172 241H84C59 241 44 226 44 201V113C44 110 44.5 107 45.5 104C32 100 24 90 21 78C33 85 45 87 59 85C42 80 31 70 27 55Z" />
      <circle className="zi-contrast" cx="92" cy="137" r="24" />
      <circle className="zi-contrast" cx="164" cy="137" r="24" />
      <circle className="zi-secondary" cx="92" cy="137" r="12" />
      <circle className="zi-secondary" cx="164" cy="137" r="12" />
      <path className="zi-contrast" d="M98 177L108 178V204L97 203C89 202 84 197 84 189C84 181 90 176 98 177Z M118 179Q128 180 138 179V205Q128 206 118 205Z M148 178L158 177C166 176 172 181 172 189C172 197 167 202 159 203L148 204Z" />
    </>
  )
}

/** A tool's icon. Decorative: the button or the row around it carries the name. */
export function SignatureIcon({ tool, size = 24 }: { tool: SignatureIconName; size?: number }): JSX.Element {
  return (
    <svg className="zak-icon" data-tool-icon={tool} viewBox="0 0 256 256" width={size} height={size} aria-hidden="true" focusable="false">
      {SHAPES[tool]}
    </svg>
  )
}

/** The drawing of each sidebar action: the eyedropper has its own, the brand kit has the tool's. */
const ACTION_ICONS: Record<ToolAction, SignatureIconName> = { screenshot: 'screenshot', record: 'record', translate: 'translate', colors: 'pipette', brand: 'colors', resources: 'resources' }

/** The icon of a tool's sidebar action, while the user hasn't chosen another. */
export function ActionIcon({ action, size = 24 }: { action: ToolAction; size?: number }): JSX.Element {
  return <SignatureIcon tool={ACTION_ICONS[action]} size={size} />
}
